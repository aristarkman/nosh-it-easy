import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { sendGiftCardForCaller } from "@/lib/gift-cards.functions";
import {
  GIFT_CARD_MAX_CENTS,
  GIFT_CARD_MIN_CENTS,
  MANUAL_PAYMENT_METHODS,
  formatCents,
  type ManualPaymentMethod,
} from "@/lib/gift-cards";

const input =
  "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

const EMPTY = {
  amount: "",
  paidBy: "" as ManualPaymentMethod | "",
  paymentNote: "",
  callerName: "",
  callerPhone: "",
  callerEmail: "",
  recipientName: "",
  recipientEmail: "",
  giftMessage: "",
};

type Created = {
  cardNumber: string;
  viewToken: string;
  emailedTo: string[];
  emailError: string | null;
  noticeError: string | null;
};

export function SendGiftCardForm({ onCreated }: { onCreated?: () => void }) {
  const send = useServerFn(sendGiftCardForCaller);
  const [form, setForm] = useState(EMPTY);
  // One id per card, so a double click or retry can't create two.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);

  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountCents = Math.round(Number(form.amount) * 100);
    if (!(amountCents >= GIFT_CARD_MIN_CENTS && amountCents <= GIFT_CARD_MAX_CENTS)) {
      toast.error(
        `Enter an amount from ${formatCents(GIFT_CARD_MIN_CENTS)} to ${formatCents(GIFT_CARD_MAX_CENTS)}.`,
      );
      return;
    }
    if (!form.paidBy) {
      toast.error("Choose how it was paid.");
      return;
    }
    const paid = MANUAL_PAYMENT_METHODS[form.paidBy];
    if (
      !window.confirm(
        `Create a ${formatCents(amountCents)} gift card, paid by: ${paid}?\n\nNothing is charged here. Make sure the payment has been collected.`,
      )
    )
      return;
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const res = await send({
        data: {
          accessToken: data.session?.access_token ?? "",
          requestId,
          amountCents,
          paidBy: form.paidBy,
          paymentNote: form.paymentNote,
          callerName: form.callerName,
          callerPhone: form.callerPhone,
          callerEmail: form.callerEmail.trim(),
          recipientName: form.recipientName,
          recipientEmail: form.recipientEmail.trim(),
          giftMessage: form.giftMessage,
        },
      });
      if (!res.ok) {
        toast.error(res.error ?? "Could not create the card");
        return;
      }
      setCreated(res);
      setForm(EMPTY);
      setRequestId(crypto.randomUUID());
      onCreated?.();
    } catch {
      toast.error("Something went wrong. Check the card list before trying again.");
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <div className="max-w-2xl space-y-2 rounded-2xl border border-green-600/40 bg-green-500/10 p-5 text-sm">
        <div className="font-display text-xl">Gift card created: {created.cardNumber}</div>
        <p>
          {created.emailError
            ? `The email failed: ${created.emailError}. Print the card or use Resend email.`
            : created.emailedTo.length
              ? `Emailed to ${created.emailedTo.join(" and ")}.`
              : "No email address, so nothing was emailed. Print the card."}
        </p>
        <p className="font-bold">Load it in Biyo, then press “Mark loaded” below.</p>
        {created.noticeError && (
          <p className="text-destructive">The load notice email failed: {created.noticeError}</p>
        )}
        <div className="flex gap-2 pt-1">
          <a
            href={`/gift-card/${created.viewToken}`}
            target="_blank"
            rel="noopener"
            className="rounded-full bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
          >
            Open / print card
          </a>
          <button
            type="button"
            onClick={() => setCreated(null)}
            className="rounded-full border border-border px-4 py-2 text-xs font-bold"
          >
            Send another
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="max-w-2xl space-y-4 rounded-2xl border border-border bg-card p-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <input className={input} required inputMode="decimal" placeholder="Amount ($)" aria-label="Amount" value={form.amount} onChange={set("amount")} />
        <select className={input} required aria-label="How it was paid" value={form.paidBy} onChange={set("paidBy")}>
          <option value="">How was it paid?</option>
          {Object.entries(MANUAL_PAYMENT_METHODS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <input className={input} placeholder="Approval or check # (optional)" aria-label="Payment note" maxLength={100} value={form.paymentNote} onChange={set("paymentNote")} />
      </div>
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-bold">From (the caller)</legend>
        <input className={input} required placeholder="Name" aria-label="Caller name" maxLength={80} value={form.callerName} onChange={set("callerName")} />
        <input className={input} type="tel" placeholder="Phone" aria-label="Caller phone" maxLength={32} value={form.callerPhone} onChange={set("callerPhone")} />
        <input className={input} type="email" placeholder="Email (optional)" aria-label="Caller email" maxLength={200} value={form.callerEmail} onChange={set("callerEmail")} />
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-bold">To</legend>
        <input className={input} placeholder="Their name" aria-label="Recipient name" maxLength={80} value={form.recipientName} onChange={set("recipientName")} />
        <input className={input} type="email" placeholder="Their email (leave empty to print)" aria-label="Recipient email" maxLength={200} value={form.recipientEmail} onChange={set("recipientEmail")} />
        <textarea className={`${input} sm:col-span-2`} rows={2} placeholder="Message (optional)" aria-label="Gift message" maxLength={300} value={form.giftMessage} onChange={set("giftMessage")} />
      </fieldset>
      <button
        type="submit"
        disabled={busy}
        className="rounded-full bg-primary px-6 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-50"
      >
        {busy ? "Creating…" : "Create and send"}
      </button>
    </form>
  );
}
