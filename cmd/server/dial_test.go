package main

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
)

func TestPickPeerUsesCanonicalNumber(t *testing.T) {
	canonical := types.NewJID("558587654321", types.DefaultUserServer)
	got, err := pickPeer([]types.IsOnWhatsAppResponse{{
		JID: types.NewJID("123456", types.HiddenUserServer), PhoneNumber: canonical, IsIn: true,
	}})
	if err != nil || got != canonical {
		t.Fatalf("got %v, %v; want %v", got, err, canonical)
	}
	if _, err := pickPeer([]types.IsOnWhatsAppResponse{{IsIn: false}}); err != errNotOnWhatsApp {
		t.Fatalf("want errNotOnWhatsApp, got %v", err)
	}
}
