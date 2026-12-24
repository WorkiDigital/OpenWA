package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"unicode"

	"go.mau.fi/whatsmeow"
)

// pairingPhone keeps only the digits of a number in international format
// (country code first). It returns "" when that cannot be a valid number.
func pairingPhone(raw string) string {
	digits := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		if unicode.IsSpace(r) || strings.ContainsRune("+-().", r) {
			return -1
		}
		return 'x'
	}, raw)
	if len(digits) < 10 || len(digits) > 15 || digits[0] == '0' || strings.ContainsRune(digits, 'x') {
		return ""
	}
	return digits
}

// handleSessionPairCode asks WhatsApp for the 8-character code that links this
// session to a phone number, as an alternative to scanning the QR code.
func (s *server) handleSessionPairCode(w http.ResponseWriter, r *http.Request) {
	sess := s.sessionByID(w, r.PathValue("sid"))
	if sess == nil {
		return
	}
	var body struct {
		Phone string `json:"phone"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	phone := pairingPhone(body.Phone)
	if phone == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Número inválido. Use país, DDD e número, por exemplo 55 85 91234 5678."})
		return
	}
	// The code can only be requested while WhatsApp is waiting to be linked.
	if sess.info().State != "qr" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Clique em Reactivate, espere o QR aparecer e tente de novo."})
		return
	}
	code, err := sess.client.PairPhone(r.Context(), phone, true, whatsmeow.PairClientChrome, "Chrome (Linux)")
	if err != nil {
		sess.log.Error("pair code failed", "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "O WhatsApp não gerou o código. Tente de novo em alguns minutos."})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"code": code})
}
