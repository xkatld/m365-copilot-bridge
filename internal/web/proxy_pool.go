package web

import (
	"context"
	"encoding/json"
	"io"
	"m365-native/internal/auth"
	"m365-native/internal/proxy"
	"net"
	"net/http"
	"sync"
	"time"
)

const PROBE_LIMIT = 5

type proxyChecks struct {
	once   sync.Once
	slots  chan struct{}
	active sync.Map
}

type ProxyProbe struct {
	OK     bool `json:"ok"`
	Status int  `json:"status,omitempty"`
	auth.ProxyHealth
}

func (s *Server) admin_proxies(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet {
		jsonOut(w, s.tokens.Proxies())
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "请求方法无效", http.StatusMethodNotAllowed)
		return
	}
	var cmd auth.ProxyCommand
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 3<<20))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&cmd) != nil || decoder.Decode(new(any)) != io.EOF {
		http.Error(w, "代理请求无效或内容过长", http.StatusBadRequest)
		return
	}
	if cmd.Action == "test" {
		if cmd.ID == "" {
			http.Error(w, "请选择代理", http.StatusBadRequest)
			return
		}
		jsonOut(w, s.check_proxy(r.Context(), cmd.ID, "", false))
		return
	}
	result, err := s.tokens.ManageProxies(cmd)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	jsonOut(w, result)
}

func parallel_probes(count int, run func(int)) {
	var workers sync.WaitGroup
	for offset := 0; offset < min(PROBE_LIMIT, count); offset++ {
		workers.Add(1)
		go func(start int) {
			defer workers.Done()
			for i := start; i < count; i += PROBE_LIMIT {
				run(i)
			}
		}(offset)
	}
	workers.Wait()
}

func (s *Server) schedule_proxies() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for now := range ticker.C {
		pool := s.tokens.Proxies()
		if !pool.Policy.Scheduled {
			continue
		}
		interval := time.Duration(pool.Policy.Minutes) * time.Minute
		ids := []string{}
		for _, node := range pool.Nodes {
			if node.Enabled && now.Sub(time.UnixMilli(node.Checked)) >= interval {
				ids = append(ids, node.ID)
			}
		}
		parallel_probes(len(ids), func(i int) {
			s.check_proxy(context.Background(), ids[i], "", true)
		})
	}
}

func (s *Server) check_proxy(ctx context.Context, id, raw string, scheduled bool) ProxyProbe {
	checks := &s.proxy_checks
	checks.once.Do(func() { checks.slots = make(chan struct{}, PROBE_LIMIT) })
	failed := func(message string) ProxyProbe {
		return ProxyProbe{ProxyHealth: auth.ProxyHealth{Error: message}}
	}
	if id != "" {
		if _, active := checks.active.LoadOrStore(id, true); active {
			return failed("代理正在检测中")
		}
		defer checks.active.Delete(id)
	}
	select {
	case checks.slots <- struct{}{}:
		defer func() { <-checks.slots }()
	case <-ctx.Done():
		return failed("检测已取消")
	}
	if id != "" {
		var err error
		raw, err = s.tokens.ProxyTarget(id, scheduled)
		if err != nil {
			return failed(err.Error())
		}
	}
	if _, active := checks.active.LoadOrStore("raw:"+raw, true); active {
		return failed("代理正在检测中")
	}
	defer checks.active.Delete("raw:" + raw)
	start := time.Now()
	result := probe_address(ctx, raw)
	result.Latency = time.Since(start).Milliseconds()
	if ctx.Err() != nil {
		return failed("检测已取消")
	}
	if id != "" {
		if err := s.tokens.RecordProxy(id, raw, result.ProxyHealth); err != nil {
			return failed(err.Error())
		}
	}
	return result
}

func probe_address(ctx context.Context, raw string) ProxyProbe {
	result := ProxyProbe{}
	cfg, err := proxy.Parse(raw)
	if err != nil || cfg.Type == proxy.KindDirect {
		result.Error = "代理格式错误"
		return result
	}
	client, err := cfg.HTTPClient()
	if err != nil {
		result.Error = "代理不可用"
		return result
	}
	defer client.CloseIdleConnections()
	client.Timeout = 12 * time.Second
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.ipify.org?format=json", nil)
	if err != nil {
		result.Error = "检测请求无效"
		return result
	}
	resp, err := client.Do(req)
	if err != nil {
		result.Error = "代理连接失败或超时"
		return result
	}
	defer resp.Body.Close()
	result.Status = resp.StatusCode
	var payload struct {
		IP string `json:"ip"`
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4097))
	if resp.StatusCode != http.StatusOK || err != nil || len(body) > 4096 || json.Unmarshal(body, &payload) != nil || net.ParseIP(payload.IP) == nil {
		result.Error = "出口地址检测失败"
		return result
	}
	result.OK, result.IP = true, payload.IP
	return result
}
