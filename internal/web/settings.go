package web

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"m365-native/internal/auth"
	"m365-native/internal/config"
	"maps"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
)

type runtimeSettings struct {
	MaxToolCallsPerTurn int    `json:"maxToolCallsPerTurn"`
	MaxToolRounds       int    `json:"maxToolRounds"`
	ContextWindow       int    `json:"contextWindow"`
	MaxOutputTokens     int    `json:"maxOutputTokens"`
	ChatTimeoutSeconds  int    `json:"chatTimeoutSeconds"`
	ImageTimeoutSeconds int    `json:"imageTimeoutSeconds"`
	LogLevel            string `json:"logLevel"`
	DebugLogPath        string `json:"debugLogPath"`
	ListenAddress       string `json:"listenAddress"`
	ConfigPath          string `json:"configPath"`
	TokenCachePath      string `json:"tokenCachePath"`
	SessionCachePath    string `json:"sessionCachePath"`
	ClientID            string `json:"clientId"`
	Authority           string `json:"authority"`
	RedirectURI         string `json:"redirectUri"`
	Scope               string `json:"scope"`
}

const DEFAULT_LISTEN = "127.0.0.1:4141"
const DEFAULT_LOG_PATH = "debug-logs.jsonl"

var STARTUP_FIELDS = map[string]string{
	"listenAddress": "M365_LISTEN", "configPath": "M365_CONFIG", "tokenCachePath": "M365_TOKEN_CACHE",
	"sessionCachePath": "M365_SESSION_CACHE", "debugLogPath": "M365_DEBUG_LOG", "clientId": "M365_CLIENT_ID",
	"authority": "M365_AUTHORITY", "redirectUri": "M365_REDIRECT_URI", "scope": "M365_SCOPE",
}

var RUNTIME_FIELDS = map[string]string{
	"maxToolCallsPerTurn": "M365_MAX_TOOL_CALLS_PER_TURN", "maxToolRounds": "M365_MAX_TOOL_ROUNDS",
	"contextWindow": "M365_CONTEXT_WINDOW", "maxOutputTokens": "M365_MAX_OUTPUT_TOKENS",
	"chatTimeoutSeconds": "M365_CHAT_TIMEOUT_SECONDS", "imageTimeoutSeconds": "M365_IMAGE_TIMEOUT_SECONDS", "logLevel": "M365_LOG_LEVEL",
}

type SettingsFields map[string]json.RawMessage

type settingsStore struct {
	mu         sync.RWMutex
	path       string
	v          runtimeSettings
	defaults   runtimeSettings
	startup    runtimeSettings
	sources    map[string]string
	load_error error
	retained   SettingsFields
}

func defaultRuntimeSettings() runtimeSettings {
	v := runtimeSettings{
		MaxToolCallsPerTurn: 1, MaxToolRounds: 16, ContextWindow: 128000, MaxOutputTokens: 16384,
		ChatTimeoutSeconds: 120, ImageTimeoutSeconds: 150, LogLevel: "info",
		DebugLogPath: DEFAULT_LOG_PATH, ListenAddress: DEFAULT_LISTEN, ConfigPath: config.Path(),
		TokenCachePath: auth.CachePath(), SessionCachePath: default_session_path(), ClientID: auth.ClientID(),
		Authority: auth.Authority(), RedirectURI: auth.RedirectURI(), Scope: auth.Scope(),
	}
	values := v.fields()
	for key, name := range STARTUP_FIELDS {
		if raw := os.Getenv(name); raw != "" {
			values[key], _ = json.Marshal(raw)
		}
	}
	for key, name := range RUNTIME_FIELDS {
		raw, ok := os.LookupEnv(name)
		if !ok {
			continue
		}
		raw = strings.TrimSpace(raw)
		if key == "logLevel" {
			if raw != "" {
				values[key], _ = json.Marshal(raw)
			}
			continue
		}
		n, err := strconv.Atoi(raw)
		switch {
		case key == "maxToolRounds" && (err != nil || n < 1 || n > 512):
			n = 32
		case key == "maxToolCallsPerTurn" && (err != nil || n < 1 || n > 64):
			n = 1
		case err != nil || n < 1:
			continue
		}
		values[key], _ = json.Marshal(n)
	}
	_ = values.decode(&v)
	return v
}

func (v runtimeSettings) fields() SettingsFields {
	data, _ := json.Marshal(v)
	var fields SettingsFields
	_ = json.Unmarshal(data, &fields)
	return fields
}

func (fields SettingsFields) decode(v *runtimeSettings) error {
	data, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

func settingsPath() string {
	if p := strings.TrimSpace(os.Getenv("M365_SETTINGS_FILE")); p != "" {
		return p
	}
	return filepath.Join(filepath.Dir(config.Path()), "settings.json")
}

func (s *settingsStore) initialize() {
	if s.sources != nil {
		return
	}
	s.defaults = defaultRuntimeSettings()
	s.startup = s.v
	s.sources = map[string]string{}
	for key, name := range STARTUP_FIELDS {
		if _, ok := os.LookupEnv(name); ok {
			s.sources[key] = "locked"
		}
	}
	if os.Getenv("M365_TOKEN_FILE") != "" {
		s.sources["tokenCachePath"] = "locked"
	}
	for key, name := range RUNTIME_FIELDS {
		if _, ok := os.LookupEnv(name); !ok {
			continue
		}
		s.sources[key] = "startup"
		if key == "maxToolCallsPerTurn" || key == "maxToolRounds" {
			s.sources[key] = "locked"
		}
	}
}

func load_settings(path string) *settingsStore {
	s := &settingsStore{path: path}
	s.initialize()
	s.v = s.defaults
	s.startup = s.defaults
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) && os.Getenv("M365_SETTINGS_FILE") == "" {
		home, _ := os.UserHomeDir()
		legacy := filepath.Join(home, ".config", "m365-native", "settings.json")
		if legacy != path {
			data, err = os.ReadFile(legacy)
		}
	}
	if os.IsNotExist(err) {
		return s
	}
	var overrides SettingsFields
	if err != nil || json.Unmarshal(data, &overrides) != nil || overrides == nil {
		s.load_error = errors.New("无法读取已有设置，请检查文件格式和权限")
		return s
	}
	s.retained = SettingsFields{}
	known := s.defaults.fields()
	for key, raw := range overrides {
		if _, ok := known[key]; !ok || s.sources[key] == "locked" {
			if string(raw) != "null" && string(raw) != `""` {
				s.retained[key] = raw
			}
			delete(overrides, key)
			continue
		}
		if string(raw) == "null" || string(raw) == `""` {
			delete(overrides, key)
		}
	}
	v := s.defaults
	if overrides.decode(&v) != nil {
		s.load_error = errors.New("已有配置字段类型错误")
		return s
	}
	s.v = v
	s.startup = v
	return s
}

var openSettingsStore = sync.OnceValue(func() *settingsStore { return load_settings(settingsPath()) })

func validateSettings(v runtimeSettings) error {
	if v.MaxToolCallsPerTurn < 1 || v.MaxToolCallsPerTurn > 64 {
		return fmt.Errorf("每轮工具调用数必须为 1-64")
	}
	if v.MaxToolRounds < 1 || v.MaxToolRounds > 512 {
		return fmt.Errorf("最大工具轮次必须为 1-512")
	}
	if v.ContextWindow < 1024 {
		return fmt.Errorf("上下文窗口不能小于 1024")
	}
	if v.MaxOutputTokens < 1 || v.MaxOutputTokens >= v.ContextWindow {
		return fmt.Errorf("最大输出必须大于 0 且小于上下文窗口")
	}
	if v.ChatTimeoutSeconds < 5 || v.ChatTimeoutSeconds > 3600 {
		return fmt.Errorf("聊天超时必须为 5-3600 秒")
	}
	if v.ImageTimeoutSeconds < 5 || v.ImageTimeoutSeconds > 3600 {
		return fmt.Errorf("图片超时必须为 5-3600 秒")
	}
	if v.LogLevel != "silent" && v.LogLevel != "error" && v.LogLevel != "warn" && v.LogLevel != "info" && v.LogLevel != "debug" {
		return fmt.Errorf("日志等级必须为 silent、error、warn、info 或 debug")
	}
	return nil
}
func (s *settingsStore) get() runtimeSettings { s.mu.RLock(); defer s.mu.RUnlock(); return s.v }
func validate_field(key, value string) error {
	if value == "" || strings.ContainsAny(value, "\x00\r\n") {
		return fmt.Errorf("配置值不能为空或含有控制字符")
	}
	switch key {
	case "authority", "redirectUri":
		u, err := url.Parse(value)
		if err != nil || u.Hostname() == "" || u.User != nil || u.Fragment != "" || strings.ContainsAny(value, " \t") {
			return fmt.Errorf("地址格式不正确")
		}
		if port := u.Port(); port != "" {
			n, err := strconv.Atoi(port)
			if err != nil || n < 1 || n > 65535 {
				return fmt.Errorf("地址端口无效")
			}
		}
		local := u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback()
		if u.Scheme != "https" && !(key == "redirectUri" && u.Scheme == "http" && local) {
			return fmt.Errorf("请使用安全的授权或回调地址")
		}
		if key == "authority" && (u.RawQuery != "" || u.ForceQuery) {
			return fmt.Errorf("授权地址不能包含查询参数")
		}
	case "clientId":
		if strings.ContainsAny(value, " \t") {
			return fmt.Errorf("客户端编号不能包含空白字符")
		}
	case "listenAddress":
		host, port, err := net.SplitHostPort(value)
		number, e := strconv.Atoi(port)
		if err != nil || e != nil || number < 1 || number > 65535 || strings.ContainsAny(host, " /\t") {
			return fmt.Errorf("监听地址需包含有效端口 1-65535")
		}
	case "configPath", "sessionCachePath", "tokenCachePath", "debugLogPath":
		if strings.HasSuffix(value, "/") || filepath.Base(value) == "." || filepath.Base(value) == ".." {
			return fmt.Errorf("路径必须包含文件名")
		}
	}
	return nil
}

func (s *settingsStore) save(v runtimeSettings) error {
	return s.update(v.fields())
}

func (s *settingsStore) update(changes SettingsFields) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.initialize()
	if s.load_error != nil {
		return s.load_error
	}
	defaults := s.defaults.fields()
	fields := s.v.fields()
	for key, raw := range changes {
		if _, ok := defaults[key]; !ok {
			return fmt.Errorf("设置字段不存在")
		}
		if string(raw) == "null" {
			raw = defaults[key]
		}
		if string(raw) == string(fields[key]) {
			continue
		}
		if s.sources[key] == "locked" {
			return fmt.Errorf("%s 由启动参数指定，不能在后台修改", key)
		}
		if _, ok := STARTUP_FIELDS[key]; ok {
			var value string
			if json.Unmarshal(raw, &value) != nil {
				return fmt.Errorf("%s 字段类型错误", key)
			}
			value = strings.TrimSpace(value)
			if key == "scope" {
				value = strings.Join(strings.Fields(value), " ")
			}
			if value == "" {
				raw = defaults[key]
			} else {
				if err := validate_field(key, value); err != nil {
					return err
				}
				raw, _ = json.Marshal(value)
			}
		}
		fields[key] = raw
	}
	var v runtimeSettings
	if fields.decode(&v) != nil {
		return fmt.Errorf("配置字段类型错误")
	}
	if err := validateSettings(v); err != nil {
		return err
	}
	if v == s.v {
		return nil
	}
	for key, value := range map[string]string{"debugLogPath": v.DebugLogPath, "tokenCachePath": v.TokenCachePath, "sessionCachePath": v.SessionCachePath, "configPath": v.ConfigPath} {
		if _, edited := changes[key]; edited && filepath.Clean(value) == filepath.Clean(s.path) {
			return fmt.Errorf("不能使用设置文件作为数据文件")
		}
	}
	if err := s.persist(v); err != nil {
		return err
	}
	s.v = v
	return nil
}

func (s *settingsStore) persist(v runtimeSettings) error {
	overrides := v.fields()
	for key, raw := range s.defaults.fields() {
		if string(raw) == string(overrides[key]) {
			delete(overrides, key)
		}
	}
	maps.Copy(overrides, s.retained)
	data, err := json.MarshalIndent(overrides, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(s.path)
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, ".settings-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, write_err := file.Write(data)
	if err = file.Close(); write_err != nil {
		return write_err
	}
	if err != nil {
		return err
	}
	return os.Rename(file.Name(), s.path)
}

func (s *settingsStore) view() (map[string]any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.initialize()
	if s.load_error != nil {
		return nil, s.load_error
	}
	sources := maps.Clone(s.sources)
	fields, defaults, active := s.v.fields(), s.defaults.fields(), s.v.fields()
	restart, pending := []string{}, []string{}
	startup := s.startup.fields()
	for key, raw := range fields {
		if string(raw) != string(defaults[key]) {
			sources[key] = "custom"
		} else if sources[key] == "" {
			sources[key] = "default"
		}
		if _, ok := STARTUP_FIELDS[key]; !ok {
			continue
		}
		restart = append(restart, key)
		active[key] = startup[key]
		if string(raw) != string(startup[key]) {
			pending = append(pending, key)
		}
	}
	slices.Sort(restart)
	slices.Sort(pending)
	return map[string]any{"ok": true, "settings": fields, "defaults": defaults, "activeSettings": active, "sources": sources, "restartRequiredFields": restart, "pendingRestartFields": pending}, nil
}

func (s *Server) adminSettings(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
	case http.MethodPut, http.MethodPatch:
		var changes SettingsFields
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536))
		if decoder.Decode(&changes) != nil || changes == nil || decoder.Decode(new(any)) != io.EOF {
			writeOpenAIError(w, 400, "invalid_request_error", "设置格式错误")
			return
		}
		if err := s.settings.update(changes); err != nil {
			var file_error *os.PathError
			if errors.As(err, &file_error) {
				writeOpenAIError(w, 500, "storage_error", "配置写入失败，请检查存储目录权限")
				return
			}
			writeOpenAIError(w, 400, "invalid_request_error", err.Error())
			return
		}
	default:
		http.Error(w, "method not allowed", 405)
		return
	}
	result, err := s.settings.view()
	if err != nil {
		writeOpenAIError(w, 500, "storage_error", err.Error())
		return
	}
	jsonOut(w, result)
}
func configuredToolCallLimit(s *settingsStore) int {
	if raw, ok := os.LookupEnv("M365_MAX_TOOL_CALLS_PER_TURN"); ok {
		if n, e := strconv.Atoi(strings.TrimSpace(raw)); e == nil && n >= 1 && n <= 64 {
			return n
		}
		return 1
	}
	return s.get().MaxToolCallsPerTurn
}
func limitToolCalls(c []detectedToolCall, n int) []detectedToolCall {
	if n < 1 {
		n = 1
	}
	if len(c) > n {
		return c[:n]
	}
	return c
}

func currentSettings() runtimeSettings { return openSettingsStore().get() }

// ApplyStartupSettingsEnv loads persisted restart-required fields before the
// rest of the application initializes. Explicit process environment variables
// always win over values saved from the web console.
func ApplyStartupSettingsEnv() {
	store := openSettingsStore()
	fields := store.startup.fields()
	defaults := store.defaults.fields()
	for key, name := range STARTUP_FIELDS {
		if _, exists := os.LookupEnv(name); exists || string(fields[key]) == string(defaults[key]) {
			continue
		}
		var value string
		if json.Unmarshal(fields[key], &value) == nil && value != "" {
			_ = os.Setenv(name, value)
		}
	}
}
