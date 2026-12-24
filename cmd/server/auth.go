package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	cookieName  = "ligacoes"
	cookieTTL   = 7 * 24 * time.Hour
	minPassword = 10
	maxFailures = 10
	failWindow  = 15 * time.Minute
)

// auth protects the whole app with one password set by the operator. Without a
// password nothing is served, so a fresh deploy is never open to the internet.
type auth struct {
	password string
	mu       sync.Mutex
	failures []time.Time
}

func (a *auth) sign(exp string) string {
	key := sha256.Sum256([]byte("ligacoes-session:" + a.password))
	m := hmac.New(sha256.New, key[:])
	m.Write([]byte(exp))
	return hex.EncodeToString(m.Sum(nil))
}

func (a *auth) loggedIn(r *http.Request) bool {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return false
	}
	exp, sig, ok := strings.Cut(c.Value, ".")
	if !ok || !hmac.Equal([]byte(sig), []byte(a.sign(exp))) {
		return false
	}
	n, err := strconv.ParseInt(exp, 10, 64)
	return err == nil && time.Now().Unix() < n
}

func (a *auth) locked() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	cut := time.Now().Add(-failWindow)
	for len(a.failures) > 0 && a.failures[0].Before(cut) {
		a.failures = a.failures[1:]
	}
	return len(a.failures) >= maxFailures
}

func (a *auth) fail() {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.failures = append(a.failures, time.Now())
}

func sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	return err == nil && u.Host == r.Host
}

func page(w http.ResponseWriter, code int, body string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(code)
	_, _ = w.Write([]byte(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ligações</title><style>body{font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}input,button{font-size:1rem;padding:.6rem;width:100%;box-sizing:border-box;margin:.3rem 0}audio{width:100%}li{margin:1rem 0}</style><body>` + body))
}

func (a *auth) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			w.WriteHeader(http.StatusOK)
			return
		}
		if len(a.password) < minPassword {
			page(w, http.StatusServiceUnavailable, `<h1>Falta a senha</h1><p>No EasyPanel, crie a variável <b>APP_PASSWORD</b> com pelo menos 10 caracteres e faça o deploy.</p>`)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !sameOrigin(r) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		if r.URL.Path == "/login" {
			a.login(w, r)
			return
		}
		if !a.loggedIn(r) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "login required"})
				return
			}
			http.Redirect(w, r, "/login", http.StatusSeeOther)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (a *auth) login(w http.ResponseWriter, r *http.Request) {
	const form = `<h1>Ligações</h1><form method="post" action="/login"><input type="password" name="password" placeholder="Senha" autofocus required><button>Entrar</button></form>`
	if r.Method != http.MethodPost {
		page(w, http.StatusOK, form)
		return
	}
	if a.locked() {
		page(w, http.StatusTooManyRequests, `<p>Muitas tentativas erradas. Aguarde 15 minutos.</p>`)
		return
	}
	got := sha256.Sum256([]byte(r.PostFormValue("password")))
	want := sha256.Sum256([]byte(a.password))
	if subtle.ConstantTimeCompare(got[:], want[:]) != 1 {
		a.fail()
		page(w, http.StatusUnauthorized, form+`<p>Senha incorreta.</p>`)
		return
	}
	exp := strconv.FormatInt(time.Now().Add(cookieTTL).Unix(), 10)
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: exp + "." + a.sign(exp), Path: "/", MaxAge: int(cookieTTL.Seconds()),
		HttpOnly: true, SameSite: http.SameSiteStrictMode,
		Secure: r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https",
	})
	http.Redirect(w, r, "/", http.StatusSeeOther)
}
