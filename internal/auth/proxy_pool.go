package auth

import (
	"errors"
	"m365-native/internal/proxy"
	"net"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
)

type ProxyPolicy struct {
	Auto      bool `json:"auto"`
	Capacity  int  `json:"capacity"`
	Scheduled bool `json:"scheduled"`
	Minutes   int  `json:"minutes"`
	Failover  bool `json:"failover"`
	Threshold int  `json:"threshold"`
}

type ProxyHealth struct {
	IP        string `json:"ip"`
	Latency   int64  `json:"latencyMs"`
	Checked   int64  `json:"checked"`
	Failures  int    `json:"failures"`
	Error     string `json:"error,omitempty"`
}

type ProxyNode struct {
	ID      string `json:"id"`
	Raw     string `json:"raw"`
	Remark  string `json:"remark"`
	Enabled bool   `json:"enabled"`
	ProxyHealth
}

type ProxyPool struct {
	Policy ProxyPolicy `json:"policy"`
	Nodes  []ProxyNode `json:"nodes"`
}

type ProxyAccount struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Auto    bool   `json:"auto"`
	Pending bool   `json:"pending"`
}

type ProxyView struct {
	ID       string         `json:"id"`
	Address  string         `json:"address"`
	Protocol string         `json:"protocol"`
	Remark   string         `json:"remark"`
	Enabled  bool           `json:"enabled"`
	Accounts []ProxyAccount `json:"accounts"`
	ProxyHealth
}

type ProxySnapshot struct {
	Policy ProxyPolicy    `json:"policy"`
	Nodes  []ProxyView    `json:"nodes"`
	Free   []ProxyAccount `json:"free"`
}

type ProxyCommand struct {
	Action    string       `json:"action"`
	ID        string       `json:"id"`
	IDs       []string     `json:"ids"`
	Account   string       `json:"account"`
	Previous  string       `json:"previous"`
	Input     string       `json:"input"`
	Protocol  string       `json:"protocol"`
	Remark    string       `json:"remark"`
	Policy    *ProxyPolicy `json:"policy"`
	Confirmed bool         `json:"confirmed"`
}

type ProxyIssue struct {
	Line   int    `json:"line"`
	Reason string `json:"reason"`
}

type ProxyResult struct {
	IDs        []string     `json:"ids"`
	Duplicates int          `json:"duplicates"`
	Issues     []ProxyIssue `json:"issues"`
	Assigned   int          `json:"assigned"`
	Remaining  int          `json:"remaining"`
}

var host_part = regexp.MustCompile(`^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$`)
var port_number = regexp.MustCompile(`^[0-9]{1,5}$`)

func pool_address(raw, protocol string) (proxy.Config, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > 2048 || strings.IndexFunc(raw, unicode.IsControl) >= 0 {
		return proxy.Config{}, errors.New("地址为空、过长或包含控制字符")
	}
	if !strings.Contains(raw, "://") && protocol != "" {
		raw = protocol + "://" + raw
	}
	cfg, err := proxy.Parse(raw)
	if err != nil || cfg.Type == proxy.KindDirect || cfg.User == "" && cfg.Pass != "" {
		return proxy.Config{}, errors.New("协议或地址格式错误")
	}
	port, err := strconv.Atoi(cfg.Port)
	if err != nil || !port_number.MatchString(cfg.Port) || port < 1 || port > 65535 {
		return proxy.Config{}, errors.New("端口须为 1 至 65535")
	}
	if len(cfg.Host) > 253 {
		return proxy.Config{}, errors.New("主机名过长")
	}
	if net.ParseIP(cfg.Host) == nil {
		if strings.Trim(cfg.Host, "0123456789.") == "" {
			return proxy.Config{}, errors.New("主机地址无效")
		}
		for _, part := range strings.Split(cfg.Host, ".") {
			if !host_part.MatchString(part) {
				return proxy.Config{}, errors.New("主机名无效")
			}
		}
	}
	cfg.Host = strings.ToLower(cfg.Host)
	cfg.Port = strconv.Itoa(port)
	return cfg, nil
}

func proxy_key(raw string) proxy.Config {
	cfg, err := pool_address(raw, "")
	if err != nil {
		return proxy.Config{Raw: raw}
	}
	cfg.Raw = ""
	return cfg
}

func default_pool() ProxyPool {
	return ProxyPool{Policy: ProxyPolicy{Capacity: 1, Minutes: 30, Threshold: 3}}
}

func (p *ProxyPool) index() map[proxy.Config]int {
	index := make(map[proxy.Config]int, len(p.Nodes))
	for i, node := range p.Nodes {
		index[proxy_key(node.Raw)] = i
	}
	return index
}

func (p *ProxyPool) add(raw string) *ProxyNode {
	p.Nodes = append(p.Nodes, ProxyNode{ID: uuid.NewString(), Raw: raw, Enabled: true})
	return &p.Nodes[len(p.Nodes)-1]
}

func (data *Cache) include_account_proxies() {
	pool := data.ProxyPool
	if pool == nil {
		initial := default_pool()
		pool = &initial
	}
	index := pool.index()
	for _, account := range data.Accounts {
		if account.Proxy == "" {
			continue
		}
		key := proxy_key(account.Proxy)
		if _, exists := index[key]; !exists {
			index[key] = len(pool.Nodes)
			node := pool.add(account.Proxy)
			node.Enabled = key.Type != ""
		}
	}
	if len(pool.Nodes) > 0 {
		data.ProxyPool = pool
	}
}

func (s *Store) change_pool(change func(*Cache) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	pool := default_pool()
	if s.data.ProxyPool != nil {
		pool = *s.data.ProxyPool
		pool.Nodes = append([]ProxyNode(nil), pool.Nodes...)
	}
	next := Cache{Accounts: append([]AccountToken{}, s.data.Accounts...), ProxyPool: &pool}
	if err := change(&next); err != nil {
		return err
	}
	previous := s.data
	s.data = next
	if err := s.saveLocked(); err != nil {
		s.data = previous
		return errors.New("代理配置保存失败")
	}
	return nil
}

func (s *Store) Proxies() ProxySnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	pool := default_pool()
	if s.data.ProxyPool != nil {
		pool = *s.data.ProxyPool
	}
	out := ProxySnapshot{Policy: pool.Policy, Nodes: []ProxyView{}, Free: []ProxyAccount{}}
	index := pool.index()
	for _, node := range pool.Nodes {
		key := proxy_key(node.Raw)
		protocol, address := string(key.Type), "地址无效"
		if key.UseTLS {
			protocol = "https"
		}
		if key.Type != "" {
			address = net.JoinHostPort(key.Host, key.Port)
		}
		out.Nodes = append(out.Nodes, ProxyView{ID: node.ID, Protocol: protocol, Address: address,
			Remark: node.Remark, Enabled: node.Enabled, Accounts: []ProxyAccount{}, ProxyHealth: node.ProxyHealth})
	}
	for _, a := range s.data.Accounts {
		account := ProxyAccount{ID: a.ID, Name: firstNonEmpty(a.Email, firstNonEmpty(a.DisplayName, a.ID)), Auto: a.ProxyAuto, Pending: a.ProxyPending}
		if a.Proxy == "" {
			out.Free = append(out.Free, account)
		} else if i, ok := index[proxy_key(a.Proxy)]; ok {
			out.Nodes[i].Accounts = append(out.Nodes[i].Accounts, account)
		}
	}
	return out
}

func (p *ProxyPool) counts(accounts []AccountToken) map[string]int {
	index := p.index()
	counts := make(map[string]int)
	for _, a := range accounts {
		if a.Proxy != "" {
			if i, ok := index[proxy_key(a.Proxy)]; ok {
				counts[p.Nodes[i].ID]++
			}
		}
	}
	return counts
}

func (p *ProxyPool) allocate(account *AccountToken, counts map[string]int) bool {
	var best *ProxyNode
	for i := range p.Nodes {
		node := &p.Nodes[i]
		if !node.Enabled || node.Checked == 0 || node.Failures > 0 || node.IP == "" || counts[node.ID] >= p.Policy.Capacity {
			continue
		}
		if best == nil || counts[node.ID] < counts[best.ID] || counts[node.ID] == counts[best.ID] &&
			(node.Latency < best.Latency || node.Latency == best.Latency && node.ID < best.ID) {
			best = node
		}
	}
	if best == nil {
		return false
	}
	account.Proxy, account.ProxyAuto, account.ProxyPending = best.Raw, true, false
	counts[best.ID]++
	return true
}

func (data *Cache) distribute(all bool, result *ProxyResult) {
	pool := data.ProxyPool
	counts, index := pool.counts(data.Accounts), pool.index()
	for i := range data.Accounts {
		a := &data.Accounts[i]
		if a.Proxy == "" {
			if !all && !(pool.Policy.Auto && a.ProxyPending) {
				continue
			}
		} else {
			if all || !a.ProxyAuto || !pool.Policy.Failover {
				continue
			}
			idx, ok := index[proxy_key(a.Proxy)]
			if !ok || pool.Nodes[idx].Failures < pool.Policy.Threshold {
				continue
			}
		}
		if pool.allocate(a, counts) {
			result.Assigned++
		} else {
			result.Remaining++
		}
	}
}

func (data *Cache) manual_proxy(id, raw string) error {
	pool := data.ProxyPool
	for i := range data.Accounts {
		a := &data.Accounts[i]
		if a.ID != id {
			continue
		}
		if raw != "" {
			cfg, err := pool_address(raw, "")
			if err != nil {
				return err
			}
			key := proxy_key(cfg.Raw)
			if idx, ok := pool.index()[key]; ok {
				node := pool.Nodes[idx]
				if proxy_key(a.Proxy) != key && (!node.Enabled || pool.counts(data.Accounts)[node.ID] >= pool.Policy.Capacity) {
					return errors.New("代理已禁用或绑定数已达上限")
				}
				raw = node.Raw
			} else {
				raw = pool.add(cfg.Raw).Raw
			}
		}
		a.Proxy, a.ProxyAuto, a.ProxyPending = raw, false, false
		return nil
	}
	return errors.New("账号不存在")
}

func (p *ProxyPool) find(id string) *ProxyNode {
	for i := range p.Nodes {
		if p.Nodes[i].ID == id {
			return &p.Nodes[i]
		}
	}
	return nil
}

func (s *Store) ProxyTarget(id string, scheduled bool) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if pool := s.data.ProxyPool; pool != nil {
		if node := pool.find(id); node != nil {
			if scheduled && (!pool.Policy.Scheduled || !node.Enabled || time.Since(time.UnixMilli(node.Checked)) < time.Duration(pool.Policy.Minutes)*time.Minute) {
				return "", errors.New("已跳过本次检测")
			}
			if _, err := pool_address(node.Raw, ""); err != nil {
				return "", err
			}
			return node.Raw, nil
		}
	}
	return "", errors.New("代理不存在")
}

func (s *Store) RecordProxy(id, raw string, health ProxyHealth) error {
	return s.change_pool(func(data *Cache) error {
		node := data.ProxyPool.find(id)
		if node == nil || node.Raw != raw {
			return errors.New("代理已变更，请重新检测")
		}
		health.Checked = time.Now().UnixMilli()
		if health.Error != "" {
			health.Failures = node.Failures + 1
		}
		node.ProxyHealth = health
		if data.ProxyPool.Policy.Auto || data.ProxyPool.Policy.Failover {
			data.distribute(false, &ProxyResult{})
		}
		return nil
	})
}

func (p *ProxyPool) import_nodes(cmd ProxyCommand, result *ProxyResult) error {
	if cmd.Protocol == "" {
		cmd.Protocol = "socks5"
	}
	if cmd.Protocol != "http" && cmd.Protocol != "https" && cmd.Protocol != "socks5" {
		return errors.New("默认协议无效")
	}
	index := p.index()
	count := 0
	for i, line := range strings.Split(cmd.Input, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		count++
		if count > 1000 {
			return errors.New("单次最多添加 1000 条代理")
		}
		cfg, err := pool_address(line, cmd.Protocol)
		if err != nil {
			result.Issues = append(result.Issues, ProxyIssue{Line: i + 1, Reason: err.Error()})
			continue
		}
		key := proxy_key(cfg.Raw)
		if _, exists := index[key]; exists {
			result.Duplicates++
			continue
		}
		index[key] = len(p.Nodes)
		node := p.add(cfg.Raw)
		node.Remark = cmd.Remark
		result.IDs = append(result.IDs, node.ID)
	}
	if count == 0 {
		return errors.New("请输入代理地址")
	}
	return nil
}

func (data *Cache) batch_nodes(cmd ProxyCommand) error {
	if len(cmd.IDs) == 0 || len(cmd.IDs) > 1000 {
		return errors.New("请选择 1 至 1000 条代理")
	}
	pool := data.ProxyPool
	counts := pool.counts(data.Accounts)
	selected := make(map[string]bool, len(cmd.IDs))
	for _, id := range cmd.IDs {
		if id == "" || selected[id] {
			return errors.New("代理编号无效或重复")
		}
		selected[id] = true
	}
	next := pool.Nodes[:0]
	for _, node := range pool.Nodes {
		if selected[node.ID] {
			delete(selected, node.ID)
			if cmd.Action == "delete" {
				if counts[node.ID] != 0 {
					return errors.New("请先解绑已关联的账号")
				}
				continue
			}
			node.Enabled = cmd.Action == "enable"
			if node.Enabled {
				if _, err := pool_address(node.Raw, ""); err != nil {
					return err
				}
			}
		}
		next = append(next, node)
	}
	if len(selected) != 0 {
		return errors.New("代理已变更，请刷新列表")
	}
	pool.Nodes = next
	return nil
}

func (data *Cache) edit_node(node *ProxyNode, cmd ProxyCommand) error {
	node.Remark = cmd.Remark
	if strings.TrimSpace(cmd.Input) == "" {
		return nil
	}
	cfg, err := pool_address(cmd.Input, "")
	if err != nil {
		return err
	}
	pool := data.ProxyPool
	if idx, ok := pool.index()[proxy_key(cfg.Raw)]; ok {
		if pool.Nodes[idx].ID != node.ID {
			return errors.New("代理已存在")
		}
		return nil
	}
	previous := proxy_key(node.Raw)
	for i := range data.Accounts {
		a := &data.Accounts[i]
		if a.Proxy != "" && proxy_key(a.Proxy) == previous {
			if !cmd.Confirmed {
				return errors.New("该代理已绑定账号，请确认后更换")
			}
			a.Proxy = cfg.Raw
		}
	}
	node.Raw, node.ProxyHealth = cfg.Raw, ProxyHealth{}
	return nil
}

func (data *Cache) bind_node(node *ProxyNode, cmd ProxyCommand) error {
	for _, account := range data.Accounts {
		if account.ID != cmd.Account || cmd.Account == "" {
			continue
		}
		if cmd.Action == "unbind" {
			if proxy_key(account.Proxy) != proxy_key(node.Raw) {
				return errors.New("绑定已变更，请刷新列表")
			}
			return data.manual_proxy(account.ID, "")
		}
		if account.Proxy != "" {
			old := data.ProxyPool.find(cmd.Previous)
			if old == nil || proxy_key(old.Raw) != proxy_key(account.Proxy) {
				return errors.New("账号已绑定其他代理")
			}
		} else if cmd.Previous != "" {
			return errors.New("绑定已变更，请刷新列表")
		}
		return data.manual_proxy(account.ID, node.Raw)
	}
	return errors.New("账号不存在")
}

func (s *Store) ManageProxies(cmd ProxyCommand) (ProxyResult, error) {
	result := ProxyResult{IDs: []string{}, Issues: []ProxyIssue{}}
	err := s.change_pool(func(data *Cache) error {
		pool := data.ProxyPool
		cmd.Remark = strings.TrimSpace(cmd.Remark)
		if len([]rune(cmd.Remark)) > 100 || strings.IndexFunc(cmd.Remark, unicode.IsControl) >= 0 {
			return errors.New("备注最多 100 字且不能换行")
		}
		switch cmd.Action {
		case "import":
			return pool.import_nodes(cmd, &result)
		case "edit", "bind", "unbind":
			node := pool.find(cmd.ID)
			if node == nil {
				return errors.New("代理不存在")
			}
			if cmd.Action == "edit" {
				return data.edit_node(node, cmd)
			}
			return data.bind_node(node, cmd)
		case "enable", "disable", "delete":
			if cmd.Action == "delete" && !cmd.Confirmed {
				return errors.New("请确认删除代理")
			}
			return data.batch_nodes(cmd)
		case "assign":
			data.distribute(true, &result)
		case "settings":
			policy := cmd.Policy
			if policy == nil || policy.Capacity < 1 || policy.Capacity > 10000 || policy.Minutes < 1 || policy.Minutes > 1440 || policy.Threshold < 1 || policy.Threshold > 100 {
				return errors.New("绑定上限、检测间隔或失败阈值无效")
			}
			pool.Policy = *policy
		default:
			return errors.New("不支持的代理操作")
		}
		return nil
	})
	return result, err
}
