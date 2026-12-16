import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Mail, Printer } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { buildReceipt, receiptHtml, type ReceiptOrder } from "@/lib/receipt";
import { emailReceipt } from "@/lib/receipt.functions";

export function ReceiptDialog({
  order,
  onClose,
}: {
  order: ReceiptOrder & { id: string };
  onClose: () => void;
}) {
  const html = useMemo(() => receiptHtml(buildReceipt(order)), [order]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [to, setTo] = useState(order.customer_email ?? "");
  const [sending, setSending] = useState(false);
  const send = useServerFn(emailReceipt);

  useEffect(() => setTo(order.customer_email ?? ""), [order.id, order.customer_email]);

  const sendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const accessToken = sess.session?.access_token;
      if (!accessToken) {
        toast.error("Please sign in again.");
        return;
      }
      const res = await send({ data: { accessToken, orderId: order.id, to: to.trim() } });
      if (res.ok) toast.success(`Receipt sent to ${to.trim()}`);
      else toast.error(res.error);
    } catch {
      toast.error("Could not send the receipt. Check the email address and try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Receipt #{order.order_number}</DialogTitle>
        </DialogHeader>
        {/* No scripts in the sandbox; same-origin + modals are what allow print(). */}
        <iframe
          ref={frame}
          title={`Receipt ${order.order_number}`}
          srcDoc={html}
          sandbox="allow-same-origin allow-modals"
          className="h-[55vh] w-full rounded-lg border border-border bg-white"
        />
        <form onSubmit={sendEmail} className="flex flex-wrap items-center gap-2">
          <Input
            type="email"
            required
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="customer@email.com"
            aria-label="Customer email"
            className="min-w-[180px] flex-1"
          />
          <Button type="submit" disabled={sending || !to.trim()}>
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}
            Email
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => frame.current?.contentWindow?.print()}
          >
            <Printer className="size-4" /> Print / Save PDF
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
