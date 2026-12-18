package chathub

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"
)

type ReplyReplay struct{ frames []string }

func (*ReplyReplay) SetReadDeadline(time.Time) error { return nil }
func (*ReplyReplay) WriteMessage(int, []byte) error  { return nil }
func (r *ReplyReplay) ReadMessage() (int, []byte, error) {
	if len(r.frames) == 0 {
		return 0, nil, io.EOF
	}
	next := r.frames[0]
	r.frames = r.frames[1:]
	return 1, []byte(next), nil
}

func replay_reply(frames []string, callback func(string) error) (Result, error) {
	return read_reply(context.Background(), &ReplyReplay{frames: frames}, Request{}, "test", false, callback, nil)
}

func TestChatRepairReplay(t *testing.T) {
	first := `{"type":1,"target":"update","arguments":[{"messages":[{"author":"bot","messageId":"now","text":"春"}]}]}` + rs
	split := strings.Index(first, "春") + 1
	frames := []string{first[:split], first[split:],
		`{"type":1,"target":"update","arguments":[{"writeAtCursor":"天","messages":[{"author":"bot","text":"春天"}]},{"messages":[{"author":"bot","text":"春天"}]},{"messages":[{"author":"bot","text":"春"}]}]}` + rs,
		`{"type":1,"target":"update","arguments":[{"writeAtCursor":"哈"},{"writeAtCursor":"哈"}]}` + rs,
		`{"type":3,"invocationId":"other"}` + rs,
		`{"type":2,"item":{"messages":[{"author":"user","text":"历史"},{"author":"bot","messageId":"now","text":"春天哈哈。"},{"author":"bot","messageId":"old","text":"无关内容"},{"author":"bot","hiddenFromUser":true,"text":"隐藏"},{"author":"bot","messageType":"Progress","text":"进度"}],"result":{"value":"Success","message":"Success"},"usage":{"prompt_tokens":2,"completion_tokens":5,"total_tokens":7}}}` + rs,
		`{"type":3,"invocationId":"0"}` + rs}
	var parts []string
	res, err := replay_reply(frames, func(part string) error { parts = append(parts, part); return nil })
	if err != nil || strings.Join(parts, "|") != "春|天|哈|哈|。" || res.Text != "春天哈哈。" || res.FullText != res.Text || res.Usage == nil || res.Usage.Total != 7 {
		t.Fatalf("回放异常 %q %v", parts, err)
	}
}

func TestChatRepairFinal(t *testing.T) {
	for _, tc := range []struct{ frame, expected, reason string }{
		{`{"type":2,"item":{"result":{"value":"Success","message":"完整答复"}}}`, "完整答复", ""},
		{`{"type":2,"item":{"messages":[{"author":"bot","text":"完整答复"}]}}`, "完整答复", ""},
		{`{"type":2,"item":{"result":{"value":"MaxTokens"}}}`, "", "length"},
		{`{"type":2,"item":{"result":{"value":"ContentFiltered"}}}`, "", "content_filter"},
		{`{"type":2,"item":{"messages":[{"author":"bot","text":"历史"},{"author":"user","text":"提问"},{"author":"bot","text":"工具","contentType":"ToolCall"}],"result":{"value":"Success","message":"Success"}}}`, "", ""},
	} {
		var got strings.Builder
		res, err := replay_reply([]string{tc.frame, `{"type":3}`}, func(v string) error { got.WriteString(v); return nil })
		if err != nil || res.Text != tc.expected || got.String() != tc.expected || res.FinishReason != tc.reason {
			t.Errorf("最终结果异常 %s %v", tc.frame, err)
		}
	}
}

func TestChatRepairIncomplete(t *testing.T) {
	part := `{"type":1,"target":"update","arguments":[{"writeAtCursor":"开始"}]}`
	for _, frame := range []string{"", `{"type":3,"error":"failed"}`, `{"type":3,"error":{"code":"bad"}}`, `{"type":2,"item":{"result":{"value":"Throttled"}}}`, `{"type":2,"item":{"messages":[{"author":"bot","text":"冲突"}]}}`, "{invalid}" + rs} {
		frames := []string{part}
		if frame != "" {
			frames = append(frames, frame, `{"type":3}`)
		}
		var sent string
		_, err := replay_reply(frames, func(v string) error { sent += v; return nil })
		if err == nil || sent != "开始" {
			t.Errorf("应拒绝不完整正文 %s", frame)
		}
	}
	_, err := replay_reply([]string{part, `{"type":3}`}, func(string) error { return io.ErrClosedPipe })
	if !errors.Is(err, io.ErrClosedPipe) {
		t.Fatal("未透传写入错误")
	}
	ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()
	_, err = read_reply(ctx, &ReplyReplay{}, Request{}, "test", false, nil, nil)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("超时未终止")
	}
}
