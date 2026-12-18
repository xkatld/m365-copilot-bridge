package web

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"m365-native/internal/chathub"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestChatRepairFrames(t *testing.T) {
	for _, include := range []bool{false, true} {
		rr := httptest.NewRecorder()
		stream, err := start_chat_stream(context.Background(), rr, "id", "model", include)
		if err != nil || !rr.Flushed {
			t.Fatal("未立即刷新")
		}
		if err := stream.delta(map[string]any{"content": "测试"}, nil); err != nil {
			t.Fatal(err)
		}
		usage := chat_usage(oaiReq{}, chathub.Result{}, "测试", nil)
		if err := stream.finish("stop", usage); err != nil {
			t.Fatal(err)
		}
		header := rr.Result().Header
		if header.Get("Content-Type") != "text/event-stream; charset=utf-8" || header.Get("X-Accel-Buffering") != "no" || !strings.Contains(header.Get("Cache-Control"), "no-transform") {
			t.Fatal("响应头不正确")
		}
		frames := strings.Split(strings.TrimSpace(rr.Body.String()), "\n\n")
		count := 5
		if include {
			count++
		}
		if len(frames) != count || frames[0] != ": connected" || frames[count-1] != "data: [DONE]" || !strings.Contains(frames[1], `"role":"assistant"`) || !strings.Contains(frames[3], `"finish_reason":"stop"`) {
			t.Fatal(rr.Body.String())
		}
		for i := 1; i < count-1; i++ {
			var frame map[string]any
			if err := json.Unmarshal([]byte(strings.TrimPrefix(frames[i], "data: ")), &frame); err != nil {
				t.Fatal(err)
			}
			value, exists := frame["usage"]
			if exists != include || frame["id"] != "id" || frame["model"] != "model" || i < 4 && value != nil {
				t.Fatal("用量开关或帧顺序异常")
			}
			if i == 4 && (len(frame["choices"].([]any)) != 0 || value.(map[string]any)["total_tokens"] != float64(usage.Tokens.Total) || frame["m365"].(map[string]any)["usage_source"] != "estimated") {
				t.Fatal("用量帧异常")
			}
		}
	}
}

func TestChatRepairTools(t *testing.T) {
	calls := []detectedToolCall{{ID: "call_x", Name: "weather", Arguments: json.RawMessage(`{"city":"上海"}`)}}
	res := chathub.Result{Usage: &chathub.TokenUsage{Prompt: 2, Completion: 3, Total: 5}}
	for _, stream := range []bool{false, true} {
		rr := httptest.NewRecorder()
		usage := chat_usage(oaiReq{}, res, "", calls)
		err := writeToolResponse(rr, "id", "model", stream, calls, res, ToolReply{ctx: context.Background(), usage: usage, include_usage: true})
		body := rr.Body.String()
		if err != nil || strings.Count(body, `"finish_reason":"tool_calls"`) != 1 || strings.Count(body, `"total_tokens":5`) != 1 || strings.Count(body, `"id":"call_x"`) != 1 || !strings.Contains(body, `"usage_source":"upstream"`) || strings.Contains(body, "[DONE]") != stream {
			t.Fatalf("工具响应异常 %s", body)
		}
	}
}

func TestChatRepairErrors(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code int
		kind string
	}{{context.DeadlineExceeded, 504, "timeout_error"}, {io.ErrUnexpectedEOF, 502, "upstream_error"}, {errors.New("upstream rate limit"), 429, "rate_limit_error"}} {
		rr := httptest.NewRecorder()
		stream, err := start_chat_stream(context.Background(), rr, "id", "model", true)
		if err != nil {
			t.Fatal(err)
		}
		if chat_error(rr, stream, tc.err) != tc.code || !strings.Contains(rr.Body.String(), tc.kind) || strings.Contains(rr.Body.String(), "[DONE]") || strings.Contains(rr.Body.String(), `"stop"`) {
			t.Fatal(rr.Body.String())
		}
		rr = httptest.NewRecorder()
		chat_error(rr, nil, tc.err)
		if rr.Code != tc.code || !json.Valid(rr.Body.Bytes()) {
			t.Fatal("错误状态异常")
		}
	}
	if _, err := chat_reason(chathub.Result{}, nil); err == nil {
		t.Fatal("空正文不能正常结束")
	}
	for _, reason := range []string{"length", "content_filter"} {
		got, err := chat_reason(chathub.Result{FinishReason: reason}, nil)
		if err != nil || got != reason {
			t.Fatal("结束原因丢失")
		}
	}
}
