package chathub

import (
	"context"
	"errors"
	"strings"
)

type TokenUsage struct {
	Prompt     int64 `json:"prompt_tokens"`
	Completion int64 `json:"completion_tokens"`
	Total      int64 `json:"total_tokens"`
}

type StreamText struct {
	sent       strings.Builder
	send       func(string) error
	message_id string
	final      string
	fallback   string
	reason     string
	usage      *TokenUsage
	conflict   bool
}

func (s *StreamText) append_text(part string) error {
	if part == "" {
		return nil
	}
	if s.send != nil {
		if err := s.send(part); err != nil {
			return err
		}
	}
	s.sent.WriteString(part)
	return nil
}

func visible_reply(m map[string]any) string {
	if m["author"] != "bot" && m["author"] != "assistant" {
		return ""
	}
	if m["hiddenFromUser"] == true || m["isHidden"] == true {
		return ""
	}
	switch m["messageType"] {
	case nil, "", "Chat":
	default:
		return ""
	}
	switch m["contentType"] {
	case nil, "", "Text", "TEXT", "Markdown", "Chat":
	default:
		return ""
	}
	text, _ := m["text"].(string)
	return text
}

func (s *StreamText) update(cursor string, messages []any) error {
	current := s.sent.String()
	snapshot := ""
	for _, raw := range messages {
		m, _ := raw.(map[string]any)
		text := visible_reply(m)
		if text == "" {
			continue
		}
		id, _ := m["messageId"].(string)
		if id != "" && s.message_id != "" && id != s.message_id && !strings.HasPrefix(text, current) {
			continue
		}
		if id != "" {
			s.message_id = id
		}
		if strings.HasPrefix(text, current) {
			if len(text) > len(snapshot) {
				snapshot = text
			}
		} else if !strings.HasPrefix(current, text) {
			s.conflict = true
		}
	}
	if len(snapshot) > len(current) {
		suffix := snapshot[len(current):]
		if cursor != "" && !strings.HasSuffix(snapshot, cursor) && !strings.HasPrefix(suffix, cursor) && !strings.HasPrefix(cursor, snapshot) {
			s.conflict = true
		}
		if strings.HasPrefix(cursor, snapshot) && len(cursor) > len(snapshot) {
			suffix = cursor[len(current):]
		}
		return s.append_text(suffix)
	}
	if len(current) >= 16 && len(cursor) > len(current) && strings.HasPrefix(cursor, current) {
		cursor = cursor[len(current):]
	}
	return s.append_text(cursor)
}

func upstream_status(value string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "", "success", "succeeded", "completed", "stop", "ok", "normal", "complete", "none":
		return "", nil
	case "length", "max_tokens", "maxtokens", "maxoutputtokens", "max_tokens_reached", "maxmessagelength", "tokenlimitexceeded":
		return "length", nil
	case "content_filter", "contentfilter", "contentfiltered", "blocked", "responsibleaipolicyviolation":
		return "content_filter", nil
	case "429", "throttled", "ratelimited", "rate_limit", "toomanyrequests", "quotaexceeded":
		return "", errors.New("upstream rate limit")
	case "timeout", "timedout", "deadline_exceeded":
		return "", context.DeadlineExceeded
	case "unauthorized", "forbidden", "invalidtoken":
		return "", errors.New("upstream unauthorized")
	case "tool_calls", "function_call":
		return "tool_calls", nil
	default:
		return "", errors.New("上游返回异常结束状态")
	}
}

func (s *StreamText) metadata(m map[string]any) error {
	if m == nil {
		return nil
	}
	if v := m["error"]; v != nil && v != "" && v != false {
		code, _ := v.(string)
		if obj, ok := v.(map[string]any); ok {
			code, _ = obj["code"].(string)
		}
		if _, err := upstream_status(code); err != nil {
			return err
		}
		return errors.New("上游响应失败")
	}
	for _, key := range []string{"finishReason", "finish_reason", "status"} {
		if value, ok := m[key].(string); ok {
			reason, err := upstream_status(value)
			if err != nil {
				return err
			}
			if reason != "" {
				s.reason = reason
			}
		}
	}
	if usage, ok := m["usage"].(map[string]any); ok {
		prompt, pok := usage["prompt_tokens"].(float64)
		completion, cok := usage["completion_tokens"].(float64)
		total, tok := usage["total_tokens"].(float64)
		if pok && cok && tok && prompt >= 0 && completion >= 0 && total == prompt+completion && total > 0 && total < 1<<53 && float64(int64(prompt)) == prompt && float64(int64(completion)) == completion {
			s.usage = &TokenUsage{Prompt: int64(prompt), Completion: int64(completion), Total: int64(total)}
		}
	}
	return nil
}

func (s *StreamText) result(item map[string]any) error {
	if err := s.metadata(item); err != nil {
		return err
	}
	if res, ok := item["result"].(map[string]any); ok {
		if err := s.metadata(res); err != nil {
			return err
		}
		status, _ := res["value"].(string)
		reason, err := upstream_status(status)
		if err != nil {
			return err
		}
		if reason != "" {
			s.reason = reason
		}
		msg, _ := res["message"].(string)
		if msg != "" && (s.sent.Len() == 0 || strings.HasPrefix(msg, s.sent.String())) {
			switch strings.ToLower(strings.TrimSpace(msg)) {
			case "success", "ok", "completed", "done", "succeeded":
			default:
				s.fallback = msg
			}
		}
	}
	messages, _ := item["messages"].([]any)
	for i := len(messages) - 1; i >= 0; i-- {
		m, _ := messages[i].(map[string]any)
		if m["author"] == "user" {
			break
		}
		text := visible_reply(m)
		if text == "" {
			continue
		}
		id, _ := m["messageId"].(string)
		if id != "" && s.message_id != "" && id != s.message_id && (s.sent.Len() == 0 || !strings.HasPrefix(text, s.sent.String())) {
			continue
		}
		if err := s.metadata(m); err != nil {
			return err
		}
		s.final = text
		break
	}
	return nil
}

func (s *StreamText) complete(frame map[string]any) (string, error) {
	if err := s.result(frame); err != nil {
		return "", err
	}
	if res, ok := frame["result"].(map[string]any); ok {
		if err := s.result(res); err != nil {
			return "", err
		}
	}
	current := s.sent.String()
	final := s.final
	if final == "" {
		final = s.fallback
	}
	if s.reason == "content_filter" {
		return current, nil
	}
	if final == "" {
		if s.conflict {
			return "", errors.New("上游正文快照不一致")
		}
		return current, nil
	}
	if s.send == nil {
		return final, nil
	}
	if !strings.HasPrefix(final, current) {
		return "", errors.New("上游最终正文与已发送内容不一致")
	}
	if err := s.append_text(final[len(current):]); err != nil {
		return "", err
	}
	return s.sent.String(), nil
}
