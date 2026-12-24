package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func serve(h http.Handler, method, path, body string, hdr map[string]string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "https://app.example"+path, strings.NewReader(body))
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	for _, c := range cookies {
		r.AddCookie(c)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

var ok = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(299) })

func TestAuthClosedWithoutPassword(t *testing.T) {
	h := (&auth{password: "short"}).wrap(ok)
	for _, p := range []string{"/", "/api/sessions", "/login", "/gravacoes"} {
		if w := serve(h, "GET", p, "", nil); w.Code != 503 {
			t.Fatalf("%s: %d", p, w.Code)
		}
	}
}

func TestAuthLoginFlow(t *testing.T) {
	a := &auth{password: "uma-senha-comprida"}
	h := a.wrap(ok)
	form := map[string]string{"Content-Type": "application/x-www-form-urlencoded"}

	if w := serve(h, "GET", "/api/sessions", "", nil); w.Code != 401 {
		t.Fatalf("api without login: %d", w.Code)
	}
	if w := serve(h, "GET", "/gravacoes/a.wav", "", nil); w.Code != 303 {
		t.Fatalf("recording without login: %d", w.Code)
	}
	if w := serve(h, "POST", "/login", "password=errada", form); w.Code != 401 || len(w.Result().Cookies()) != 0 {
		t.Fatalf("wrong password: %d", w.Code)
	}
	w := serve(h, "POST", "/login", url.Values{"password": {a.password}}.Encode(), form)
	if w.Code != 303 || len(w.Result().Cookies()) != 1 {
		t.Fatalf("login: %d", w.Code)
	}
	c := w.Result().Cookies()[0]
	if w := serve(h, "GET", "/api/sessions", "", nil, c); w.Code != 299 {
		t.Fatalf("with cookie: %d", w.Code)
	}
	if w := serve(h, "POST", "/api/sessions", "{}", map[string]string{"Origin": "https://outro.example"}, c); w.Code != 403 {
		t.Fatalf("cross origin: %d", w.Code)
	}
	forged := &http.Cookie{Name: cookieName, Value: "9999999999.00"}
	if w := serve(h, "GET", "/api/sessions", "", nil, forged); w.Code != 401 {
		t.Fatalf("forged cookie: %d", w.Code)
	}
	for range maxFailures {
		serve(h, "POST", "/login", "password=x", form)
	}
	if w := serve(h, "POST", "/login", "password=x", form); w.Code != 429 {
		t.Fatalf("lockout: %d", w.Code)
	}
}
