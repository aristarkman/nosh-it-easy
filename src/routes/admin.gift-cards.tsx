import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  listGiftCards,
  resendGiftCardEmail,
  sendGiftCardLoadNotice,
  setGiftCardBiyoLoaded,
  voidGiftCard,
} from "@/lib/gift-cards.functions";
import {
  GIFT_CARD_SITE_LABEL,
  MANUAL_PAYMENT_METHODS,
  formatCents,
  type GiftCardSite,
  type ManualPaymentMethod,
} from "@/lib/gift-cards";
import { SendGiftCardForm } from "@/components/send-gift-card-form";

export const Route = createFileRoute("/admin/gift-cards")({
  head: () => ({ meta: [{ title: "Gift cards — Admin" }] }),
  component: GiftCardsAdmin,
});

type Card = {
  id: string;
  card_number: string;
  amount_cents: number;
  status: string;
  source_site: string;
  purchaser_name: string;
  purchaser_email: string;
  purchaser_phone: string | null;
  recipient_name: string | null;
  recipient_email: string | null;
  payment_reference: string;
  view_token: string;
  manual_method: string | null;
  issued_by: string | null;
  paid_at: string | null;
  emailed_at: string | null;
  email_error: string | null;
  biyo_loaded_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
};

const btn =
  "rounded-full border border-border px-3 py-1.5 text-xs font-bold transition hover:border-primary disabled:opacity-50";

function GiftCardsAdmin() {
  const doList = useServerFn(listGiftCards);
  const doLoaded = useServerFn(setGiftCardBiyoLoaded);
  const doResend = useServerFn(resendGiftCardEmail);
  const doNotice = useServerFn(sendGiftCardLoadNotice);
  const doVoid = useServerFn(voidGiftCard);
  const [cards, setCards] = useState<Card[] | null>(null);
  const [filter, setFilter] = useState<"queue" | "all">("queue");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function token() {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? "";
  }

  async function load() {
    const res = await doList({ data: { accessToken: await token() } });
    if (res.ok) setCards(res.cards);
    else toast.error(res.error ?? "Could not load gift cards");
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(
    id: string,
    fn: (t: string) => Promise<{ ok: boolean; error?: string }>,
    done: string,
  ) {
    setBusy(id);
    try {
      const res = await fn(await token());
      if (res.ok) toast.success(done);
      else toast.error(res.error ?? "Failed");
      await load();
    } finally {
      setBusy(null);
    }
  }

  const active = (cards ?? []).filter((c) => c.status === "paid");
  const queue = active.filter((c) => !c.biyo_loaded_at);
  const q = query.replace(/\s/g, "").toLowerCase();
  const shown = (filter === "queue" ? queue : (cards ?? [])).filter(
    (c) =>
      !q ||
      c.card_number.includes(q) ||
      c.purchaser_email.toLowerCase().includes(q) ||
      (c.recipient_email ?? "").toLowerCase().includes(q) ||
      c.purchaser_name.toLowerCase().replace(/\s/g, "").includes(q),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl">Gift cards</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Cards sold online. Biyo can't be loaded automatically, so each new card must be loaded by
          hand: in Biyo open Gift Cards, enter the card number, choose Add Funds, load the amount,
          then press “Mark loaded” here. A card will not scan at the register until it is loaded.
        </p>
        <button
          type="button"
          onClick={() => setSending((v) => !v)}
          className="mt-3 rounded-full bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground"
        >
          {sending ? "Close" : "Send a gift card"}
        </button>
      </div>

      {sending && <SendGiftCardForm onCreated={load} />}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Waiting to load in Biyo"
          value={String(queue.length)}
          alert={queue.length > 0}
        />
        <Stat label="Active cards" value={String(active.length)} />
        <Stat
          label="Total sold"
          value={formatCents(
            active.reduce((s, c) => s + (c.manual_method === "comp" ? 0 : c.amount_cents), 0),
          )}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(["queue", "all"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            aria-pressed={filter === f}
            className={`rounded-full px-4 py-2 text-xs font-bold uppercase tracking-wider ${
              filter === f ? "bg-primary text-primary-foreground" : "border border-border"
            }`}
          >
            {f === "queue" ? `Load in Biyo (${queue.length})` : "All cards"}
          </button>
        ))}
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search number, name or email"
          aria-label="Search gift cards"
          className="ml-auto w-full rounded-full border border-border bg-card px-4 py-2 text-sm sm:w-72"
        />
      </div>

      {cards === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
          {filter === "queue" && !q
            ? "Nothing waiting. Every card is loaded in Biyo."
            : "No cards found."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Card number</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Purchaser / recipient</th>
                <th className="px-4 py-3">Sold</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.id} className="border-b border-border align-top last:border-0">
                  <td className="px-4 py-3 font-mono text-base font-bold">{c.card_number}</td>
                  <td className="px-4 py-3 font-bold">{formatCents(c.amount_cents)}</td>
                  <td className="px-4 py-3">
                    <div>{c.purchaser_name}</div>
                    <div className="text-xs text-muted-foreground">
                      {c.purchaser_email}
                      {c.purchaser_phone ? ` · ${c.purchaser_phone}` : ""}
                    </div>
                    {c.recipient_email && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        To: {c.recipient_name ? `${c.recipient_name}, ` : ""}
                        {c.recipient_email}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {new Date(c.paid_at ?? c.created_at).toLocaleString()}
                    <div>
                      {GIFT_CARD_SITE_LABEL[c.source_site as GiftCardSite] ?? c.source_site}
                    </div>
                    <div>{c.payment_reference}</div>
                    {c.manual_method && (
                      <div className="mt-1 font-bold text-foreground">
                        Staff: {MANUAL_PAYMENT_METHODS[c.manual_method as ManualPaymentMethod] ?? c.manual_method}
                        {c.issued_by ? <div className="font-normal">{c.issued_by}</div> : null}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {c.status === "void" ? (
                      <span className="font-bold text-destructive">Void: {c.void_reason}</span>
                    ) : c.biyo_loaded_at ? (
                      <span className="font-bold text-green-700">
                        Loaded {new Date(c.biyo_loaded_at).toLocaleDateString()}
                      </span>
                    ) : (
                      <span className="font-bold text-amber-700">Needs loading in Biyo</span>
                    )}
                    {c.email_error && (
                      <div className="mt-1 text-destructive">Email failed — resend</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {c.status === "paid" && (
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          disabled={busy === c.id}
                          className={
                            c.biyo_loaded_at
                              ? btn
                              : "rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
                          }
                          onClick={() =>
                            run(
                              c.id,
                              (t) =>
                                doLoaded({
                                  data: { accessToken: t, id: c.id, loaded: !c.biyo_loaded_at },
                                }),
                              c.biyo_loaded_at ? "Moved back to the queue" : "Marked loaded",
                            )
                          }
                        >
                          {c.biyo_loaded_at ? "Undo loaded" : "Mark loaded"}
                        </button>
                        <a href={`/gift-card/${c.view_token}`} target="_blank" rel="noopener" className={btn}>
                          Open / print
                        </a>
                        <button
                          disabled={busy === c.id}
                          className={btn}
                          onClick={() =>
                            run(
                              c.id,
                              (t) => doResend({ data: { accessToken: t, id: c.id } }),
                              "Email sent",
                            )
                          }
                        >
                          Resend email
                        </button>
                        {!c.biyo_loaded_at && (
                          <button
                            disabled={busy === c.id}
                            className={btn}
                            onClick={() =>
                              run(
                                c.id,
                                (t) => doNotice({ data: { accessToken: t, id: c.id } }),
                                "Load notice sent",
                              )
                            }
                          >
                            Email load notice
                          </button>
                        )}
                        <button
                          disabled={busy === c.id}
                          className={btn}
                          onClick={() => {
                            const reason = window.prompt(
                              "Void this card? This only disables the customer's printable page. It does NOT refund the payment or remove the balance in Biyo — do those separately.\n\nReason:",
                            );
                            if (reason?.trim())
                              void run(
                                c.id,
                                (t) => doVoid({ data: { accessToken: t, id: c.id, reason } }),
                                "Card voided",
                              );
                          }}
                        >
                          Void
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, alert }: { label: string; value: string; alert?: boolean }) {
  return (
    <div
      className={`rounded-xl border p-4 ${alert ? "border-amber-500 bg-amber-50" : "border-border bg-card"}`}
    >
      <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 font-display text-3xl">{value}</div>
    </div>
  );
}
