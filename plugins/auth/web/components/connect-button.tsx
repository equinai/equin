import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { useState } from "react";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import {
  currentWorktreeName,
  notGrantedWarning,
  startConnectFlow,
} from "../connect";
import { useTransport } from "@plugins/primitives/plugins/networking/web";

export interface ConnectButtonProps {
  providerId: string;
  /** Scopes to ask for beside the held ones, when they come as data (what central found missing, what a past run lacked). A feature's own: `GrantAccessButton`. */
  scopes?: readonly string[];
  label?: string;
  variant?: "default" | "outline";
  onConnected?: (identity: { email?: string; accountId: string }) => void;
}

export function ConnectButton({
  providerId,
  scopes,
  label = "Connect",
  variant = "default",
  onConnected,
}: ConnectButtonProps) {
  const toast = useToast();
  const transport = useTransport();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant={variant}
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const result = await startConnectFlow(transport, {
            providerId,
            worktree: currentWorktreeName(),
            scopes: scopes && [...scopes],
          });
          const warning = notGrantedWarning(result);
          if (result.ok && result.identity) onConnected?.(result.identity);
          if (warning) {
            toast({
              type: "auth",
              category: "other",
              ...warning,
              variant: "warning",
            });
          } else if (result.ok && result.identity) {
            toast({
              type: "auth",
              category: "other",
              title: "Connected",
              description: `${result.identity.email ?? result.identity.accountId}`,
              variant: "success",
            });
          } else if (result.message && result.message !== "cancelled") {
            toast({
              type: "auth",
              category: "other",
              title: "Connect failed",
              description: result.message,
              variant: "error",
            });
          }
        } catch (err) {
          toast({
            type: "auth",
            category: "other",
            title: "Connect failed",
            description: err instanceof Error ? err.message : String(err),
            variant: "error",
          });
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </Button>
  );
}
