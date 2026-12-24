import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { getMic, openCall } from "@/lib/webrtc";
import { endCall, startCall } from "@/services/calls";
import { registerOwnConnection } from "@/stores/calls";

export const useStartCall = (sid: string, micId: string | null) =>
  useMutation({
    mutationFn: async (vars: { phone: string; record: boolean }) => {
      const mic = await getMic(micId);
      let callId = "";
      try {
        callId = (await startCall(sid, vars.phone, vars.record)).call.callId;
        registerOwnConnection(callId, await openCall(sid, callId, mic));
      } catch (e) {
        mic.getTracks().forEach((t) => t.stop());
        if (callId) await endCall(sid, callId).catch(() => {});
        throw e;
      }
      return callId;
    },
    onError: (e: Error) => {
      const m = e.message;
      if (m.includes("429")) toast.error("Limit reached: max concurrent calls.");
      else if (m.includes("503")) toast.error("WhatsApp not paired.");
      else toast.error(m);
    },
  });
