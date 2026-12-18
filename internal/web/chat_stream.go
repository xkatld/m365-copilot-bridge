package web

import (
	"context"
	"errors"
	"m365-native/internal/chathub"
	"net"
	"net/http"
	"time"
)

type ChatStream struct {
	ctx           context.Context
	w             http.ResponseWriter
	flush         http.Flusher
	id            string
	model         string
	created       int64
	include_usage bool
}

func start_chat_stream(ctx context.Context, w http.ResponseWriter, id, model string, include_usage bool) (*ChatStream, error) {
	f, ok := w.(http.Flusher)
	if !ok {
		return nil, errors.New("响应不支持流式传输")
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("X-Accel-Buffering", "no")
	stream := &ChatStream{ctx: ctx, w: w, flush: f, id: id, model: model, created: time.Now().Unix(), include_usage: include_usage}
	if err := sseRaw(ctx, w, f, ": connected\n\n"); err != nil {
		return nil, err
	}
	return stream, stream.delta(map[string]any{"role": "assistant"}, nil)
}

func (s *ChatStream) emit(chunk map[string]any) error {
	return sseRaw(s.ctx, s.w, s.flush, "data: "+mustJSON(chunk)+"\n\n")
}

func (s *ChatStream) chunk(choices []any) map[string]any {
	chunk := map[string]any{"id": s.id, "object": "chat.completion.chunk", "created": s.created, "model": s.model, "choices": choices}
	if s.include_usage {
		chunk["usage"] = nil
	}
	return chunk
}

func (s *ChatStream) delta(delta map[string]any, reason any) error {
	return s.emit(s.chunk([]any{map[string]any{"index": 0, "delta": delta, "finish_reason": reason}}))
}

func (s *ChatStream) tools(calls []detectedToolCall) error {
	for i, raw := range toolCallMaps(calls) {
		call := raw.(map[string]any)
		call["index"] = i
		if err := s.delta(map[string]any{"tool_calls": []any{call}}, nil); err != nil {
			return err
		}
	}
	return nil
}

func (s *ChatStream) finish(reason string, usage ChatUsage) error {
	if err := s.delta(map[string]any{}, reason); err != nil {
		return err
	}
	if s.include_usage {
		chunk := s.chunk([]any{})
		chunk["usage"] = usage.Tokens
		chunk["m365"] = map[string]any{"usage_source": usage.Source}
		if err := s.emit(chunk); err != nil {
			return err
		}
	}
	return sseRaw(s.ctx, s.w, s.flush, "data: [DONE]\n\n")
}

func chat_error(w http.ResponseWriter, stream *ChatStream, err error) int {
	status, kind, message := http.StatusBadGateway, "upstream_error", "上游响应未完整结束"
	var net_err net.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &net_err) && net_err.Timeout():
		status, kind, message = http.StatusGatewayTimeout, "timeout_error", "上游响应超时"
	case IsRateLimited(err):
		status, kind, message = http.StatusTooManyRequests, "rate_limit_error", "上游请求已限流"
	case errors.Is(err, context.Canceled):
		return 499
	}
	if stream == nil {
		writeOpenAIError(w, status, kind, message)
	} else {
		_ = stream.emit(map[string]any{"error": map[string]any{"message": message, "type": kind}})
	}
	return status
}

func chat_reason(res chathub.Result, calls []detectedToolCall) (string, error) {
	if res.FinishReason == "length" || res.FinishReason == "content_filter" {
		return res.FinishReason, nil
	}
	if len(calls) > 0 {
		return "tool_calls", nil
	}
	if res.FinishReason == "tool_calls" || res.Text == "" && len(res.Images) == 0 {
		return "", errors.New("缺少上游正文或工具调用")
	}
	return "stop", nil
}
