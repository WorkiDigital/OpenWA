package main

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/whatsmeow/types"

	"wacalls/internal/voip/core"
)

// ringTimeout ends an outgoing call that nobody answers. WhatsApp leaves that to
// the caller, so without it the call would stay "ringing" forever.
const ringTimeout = 60 * time.Second

var errNotOnWhatsApp = errors.New("Esse número não tem WhatsApp. Confira país, DDD e número.")

// pickPeer chooses the address WhatsApp itself reports for the dialed number.
// It can differ from what was typed: many Brazilian accounts are registered
// without the extra 9.
func pickPeer(found []types.IsOnWhatsAppResponse) (types.JID, error) {
	for _, r := range found {
		if !r.IsIn {
			continue
		}
		if r.PhoneNumber.Server == types.DefaultUserServer && r.PhoneNumber.User != "" {
			return r.PhoneNumber, nil
		}
		if !r.JID.IsEmpty() {
			return r.JID, nil
		}
	}
	return types.EmptyJID, errNotOnWhatsApp
}

func (s *Session) resolvePeer(ctx context.Context, digits string) (types.JID, error) {
	found, err := s.client.IsOnWhatsApp(ctx, []string{"+" + digits})
	if err != nil {
		return types.EmptyJID, err
	}
	return pickPeer(found)
}

// expireRinging hangs up an outgoing call that is still ringing after after.
func (s *server) expireRinging(sess *Session, callID string, after time.Duration) {
	time.AfterFunc(after, func() {
		ac, ok := sess.reg.get(callID)
		if !ok {
			return
		}
		if cur := ac.cm.CurrentCall(); cur == nil || !cur.IsRinging() {
			return
		}
		sess.log.Info("call not answered, hanging up", "call", callID)
		_ = ac.cm.EndCall(context.Background(), core.EndCallReasonTimeout)
		sess.removeCall(callID)
		s.broker.endCall(callID, "no_answer")
	})
}
