import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { getMic, openCall } from "@/lib/webrtc";
import { acceptCall, endCall } from "@/services/calls";
import { registerOwnConnection, clearIncoming } from "@/stores/calls";

export const useAcceptCall = (micId: string | null) =>
  useMutation({
    mutationFn: async (vars: { sid: string; callId: string }) => {
      const mic = await getMic(micId);
      const res = await acceptCall(vars.sid, vars.callId).catch((e) => {
        mic.getTracks().forEach((t) => t.stop());
        throw e;
      });
      try {
        const conn = await openCall(vars.sid, res.call.callId, mic);
        registerOwnConnection(res.call.callId, conn);
      } catch (wrtcErr) {
        mic.getTracks().forEach((t) => t.stop());
        try {
          await endCall(vars.sid, res.call.callId);
        } catch {}
        throw wrtcErr;
      }
      clearIncoming();
      return res.call.callId;
    },
    onError: (e: Error) => {
      if (e.message.includes("409")) {
        clearIncoming();
        return;
      }
      toast.error(e.message);
    },
  });
