import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useSessions } from "@/stores/sessions";
import type { SessionInfo } from "@/types/session";

const PairByCode = ({ sid }: { sid: string }) => {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setCode("");
    try {
      const r = await fetch(`/api/sessions/${sid}/paircode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = (await r.json().catch(() => ({}))) as { code?: string; error?: string };
      if (r.ok && data.code) setCode(data.code);
      else setError(data.error ?? "Não foi possível gerar o código.");
    } catch {
      setError("Sem conexão com o servidor.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-2 border-t pt-4 text-center">
      <p className="text-sm font-medium">Ou conecte com código</p>
      <input
        type="tel"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        placeholder="55 85 91234 5678"
        aria-label="Número do WhatsApp com país e DDD"
        className="h-10 rounded-md border bg-transparent px-3 text-center text-sm"
      />
      <button
        type="submit"
        disabled={busy || !phone.trim()}
        className="h-10 rounded-md border text-sm font-medium disabled:opacity-50"
      >
        {busy ? "Gerando…" : "Gerar código"}
      </button>
      {code && (
        <>
          <p className="font-mono text-3xl font-bold tracking-widest">{code}</p>
          <p className="text-xs">
            No celular: WhatsApp → Aparelhos conectados → Conectar aparelho → Conectar com número de telefone.
          </p>
        </>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </form>
  );
};

export const SessionPairing = ({ session }: { session: SessionInfo }) => {
  const qr = useSessions((s) => s.qrs[session.id]);

  return (
    <div className="flex min-h-[55vh] items-center justify-center">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <CardTitle>Pair {session.name}</CardTitle>
          <CardDescription>
            Open WhatsApp → Linked devices → Link a device, then scan.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4">
          {qr ? (
            <div className="rounded-lg border bg-white p-3">
              <QRCodeSVG value={qr} size={232} marginSize={1} />
            </div>
          ) : session.state === "logged_out" ? (
            <Badge variant="destructive">Disconnected — use Reactivate above to get a QR</Badge>
          ) : (
            <>
              <Skeleton className="h-[258px] w-[258px] rounded-lg" />
              <Badge variant="muted" className="gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin" /> Waiting for QR…
              </Badge>
            </>
          )}
          {qr && <PairByCode key={session.id} sid={session.id} />}
        </CardContent>
      </Card>
    </div>
  );
};
