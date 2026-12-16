import { createFileRoute, Link, useNavigate, redirect } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CreditCard, Wallet, AlertTriangle, Lock, Tag, Gift } from "lucide-react";
import { useOrder, fmt, LOCATIONS } from "@/lib/order-context";
import { useCustomerAuth } from "@/lib/customer-auth";
import { supabase } from "@/integrations/supabase/client";
import { chargeWithToken, getFtdConfig, getGooglePayConfig } from "@/lib/ipospays.functions";
import {
  sendOrderStatusSms,
  sendStaffNewOrderAlert,
  subscribeToSmsUpdates,
} from "@/lib/sms.functions";
import { dispatchShipday } from "@/lib/shipday.functions";
import { estimateDriverPickup } from "@/lib/drive-time.functions";
import { pickupNoteSegment } from "@/lib/shipday-times";
import { reportSystemAlert } from "@/lib/system-alerts";
import { markCartRecovered, track } from "@/lib/analytics";
import {
  POINTS_PER_REWARD,
  REWARD_VALUE,
  discountForRewards,
  maxRewardsRedeemable,
} from "@/lib/loyalty";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { geocodeAddress } from "@/lib/geocoding.functions";
import { recordPromoRedemption } from "@/lib/promo.functions";
import { priceCart } from "@/lib/order-pricing.functions";
import { pointInPolygon } from "@/lib/point-in-polygon";
import { verifyDeliveryZone } from "@/lib/delivery-zone.functions";
import {
  normalizeCardNumber,
  normalizeCvv,
  normalizeExpiry,
  sanitizeAndValidateCardFields,
} from "@/lib/card-fields";

type SavedAddress = {
  id: string;
  label: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  state: string;
  zip: string;
  is_default: boolean;
};

const PAY_IN_PERSON_THRESHOLD = 100;
const TIP_PRESETS = [0.15, 0.18, 0.2];

export const Route = createFileRoute("/checkout")({
  head: () => ({
    meta: [
      { title: "Checkout — The Kosher Nosh" },
      { name: "description", content: "Complete your Kosher Nosh order." },
    ],
  }),
  beforeLoad: () => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("kn-order-v1");
        const s = raw ? JSON.parse(raw) : null;
        if (!s?.cart?.length) throw redirect({ to: "/cart" });
      } catch (e) {
        if ((e as { isRedirect?: boolean })?.isRedirect) throw e;
      }
    }
  },
  component: CheckoutPage,
});

declare global {
  interface Window {
    postData?: () => Promise<{ payment_token_id?: string; paymentTokenId?: string } | undefined>;
    // gpay.js expects a global function with this exact (typo'd, per
    // iPOSpays' own docs) name to receive the encrypted payment token.
    getPayementInfo?: (token: Record<string, unknown>) => void;
    initializeGooglePay?: (
      transactionInfo: Record<string, unknown>,
      merchantId: string,
      mode: string,
      buttonStyles: Record<string, unknown>,
    ) => void;
  }
}

function CheckoutPage() {
  const navigate = useNavigate();
  const {
    cart,
    subtotal,
    taxableSubtotal,
    location,
    orderType,
    whenType: ctxWhen,
    scheduledTime: ctxSched,
    clearCart,
    setLocation,
  } = useOrder();
  const auth = useCustomerAuth();
  const loc = LOCATIONS.find((l) => l.id === location);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [smsConsent, setSmsConsent] = useState(false);
  const [utensilsRequested, setUtensilsRequested] = useState(false);
  const [isGift, setIsGift] = useState(false);
  const [giftMessage, setGiftMessage] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [zip, setZip] = useState("");
  const [whenType, setWhenType] = useState<"asap" | "schedule">(ctxWhen ?? "asap");
  const [scheduledTime, setScheduledTime] = useState(ctxSched ?? "");
  const [pay, setPay] = useState<"card" | "in-person" | "googlepay">("card");
  const [submitting, setSubmitting] = useState(false);
  const [orderNote, setOrderNote] = useState("");

  const [tipMode, setTipMode] = useState<"preset" | "custom" | "none">("preset");
  const [tipPreset, setTipPreset] = useState<number>(0.18);
  const [tipCustom, setTipCustom] = useState<string>("");

  type Zone = {
    id: string;
    name: string;
    fee: number;
    minimum: number;
    polygon: { lat: number; lng: number }[];
  };
  const [zones, setZones] = useState<Zone[]>([]);
  const [otherZones, setOtherZones] = useState<Zone[]>([]);
  const [geo, setGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [closedToday, setClosedToday] = useState<string | null>(null);
  const [onlineHours, setOnlineHours] = useState<
    {
      day_of_week: number;
      open_time: string | null;
      close_time: string | null;
      is_closed: boolean;
    }[]
  >([]);
  const [closures, setClosures] = useState<{ start_date: string; end_date: string; reopen_time: string | null }[]>([]);

  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddrId, setSelectedAddrId] = useState<string>("");

  const [ftdReady, setFtdReady] = useState(false);
  // Which store's TPN the currently-loaded card form was minted for.
  const ftdLocationRef = useRef<string | null>(null);

  const [gpayReady, setGpayReady] = useState(false);
  const gpayLoadedRef = useRef(false);
  const [gpayConfig, setGpayConfig] = useState<{
    scriptUrl: string;
    merchantId: string;
    mode: string;
  } | null>(null);
  const googlePayTokenRef = useRef<Record<string, unknown> | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (ctxWhen) setWhenType(ctxWhen);
    setScheduledTime(ctxSched ?? "");
  }, [ctxWhen, ctxSched]);

  // Promo code
  const [promoInput, setPromoInput] = useState("");
  const [promoChecking, setPromoChecking] = useState(false);
  const [promo, setPromo] = useState<{
    id: string;
    code: string;
    discount_type: "percent" | "fixed" | "bogo";
    discount_value: number;
    bogo_buy_item_id: string | null;
    bogo_get_item_id: string | null;
  } | null>(null);

  // Loyalty: 1 pt / $1, 100 pts = $5 off
  const [loyaltyBalance, setLoyaltyBalance] = useState(0);
  const [rewardsToUse, setRewardsToUse] = useState(0);

  // Autofill from profile + addresses when signed in
  useEffect(() => {
    if (!auth.authed || !auth.userId) return;
    (async () => {
      const [{ data: profile }, { data: addrs }] = await Promise.all([
        supabase
          .from("customer_profiles")
          .select("full_name,phone,email")
          .eq("user_id", auth.userId!)
          .maybeSingle(),
        supabase
          .from("customer_addresses")
          .select("id,label,address_line1,address_line2,city,state,zip,is_default")
          .eq("user_id", auth.userId!)
          .order("is_default", { ascending: false }),
      ]);
      if (profile) {
        if (profile.full_name) setName((n) => n || profile.full_name!);
        if (profile.phone) setPhone((p) => p || profile.phone!);
        if (profile.email) setEmail((e) => e || profile.email!);
      } else if (auth.email) {
        setEmail((e) => e || auth.email);
      }
      const list = (addrs ?? []) as SavedAddress[];
      setSavedAddresses(list);
      const def = list.find((a) => a.is_default) ?? list[0];
      if (def && orderType === "delivery" && !address) {
        setSelectedAddrId(def.id);
        setAddress(
          `${def.address_line1}${def.address_line2 ? `, ${def.address_line2}` : ""}, ${def.city}, ${def.state}`,
        );
        setZip(def.zip);
      }
    })();
  }, [auth.authed, auth.userId, auth.email, orderType, address]);

  useEffect(() => {
    if (!location) return;
    (async () => {
      const today = new Date().toISOString().slice(0, 10);
      const otherLocationId = LOCATIONS.find((l) => l.id !== location)?.id;
      const [{ data: z }, { data: zOther }, { data: c }, { data: h }] = await Promise.all([
        supabase
          .from("delivery_zone_polygons")
          .select("id,name,fee,minimum,polygon")
          .eq("location_id", location)
          .eq("active", true)
          .order("sort_order"),
        otherLocationId
          ? supabase
              .from("delivery_zone_polygons")
              .select("id,name,fee,minimum,polygon")
              .eq("location_id", otherLocationId)
              .eq("active", true)
              .order("sort_order")
          : Promise.resolve({ data: [] as unknown[] }),
        supabase
          .from("store_closures")
          .select("reason,location_id,start_date,end_date,reopen_time")
          .gte("end_date", today),
        supabase
          .from("store_hours")
          .select("day_of_week,open_time,close_time,is_closed,hours_kind,location_id")
          .eq("location_id", location)
          .eq("hours_kind", "online"),
      ]);
      const mapZones = (rows: unknown[]): Zone[] =>
        (rows ?? []).map((r) => {
          const x = r as {
            id: string;
            name: string;
            fee: number | string;
            minimum: number | string;
            polygon: unknown;
          };
          return {
            id: x.id,
            name: x.name,
            fee: Number(x.fee),
            minimum: Number(x.minimum),
            polygon: (x.polygon as { lat: number; lng: number }[]) ?? [],
          };
        });
      setZones(mapZones((z ?? []) as unknown[]));
      setOtherZones(mapZones((zOther ?? []) as unknown[]));
      const allClosures = (c ?? []).filter(
        (x) => x.location_id === null || x.location_id === location,
      );
      setClosures(allClosures.map((x) => ({ start_date: x.start_date, end_date: x.end_date, reopen_time: x.reopen_time })));
      const hitToday = allClosures.find((x) => x.start_date <= today && x.end_date >= today);
      const stillClosedNow =
        hitToday &&
        (hitToday.end_date !== today ||
          !hitToday.reopen_time ||
          (() => {
            const [rh, rm] = hitToday.reopen_time!.split(":").map(Number);
            const now = new Date();
            return now.getHours() * 60 + now.getMinutes() < rh * 60 + rm;
          })());
      setClosedToday(stillClosedNow ? (hitToday.reason ?? "Closed today") : null);
      setOnlineHours((h ?? []) as typeof onlineHours);
    })();
  }, [location]);

  // Load the Freedom-to-Design script when card is selected. Each store has
  // its own iPOSpays TPN, and a card token is only valid for the TPN that
  // minted it, so the form is (re)loaded for the current store — including
  // when the customer switches stores mid-checkout.
  useEffect(() => {
    if (pay !== "card" || !location) return;
    if (ftdLocationRef.current === location) return;
    const forLocation = location;
    document.getElementById("ftd")?.remove();
    ftdLocationRef.current = forLocation;
    setFtdReady(false);
    (async () => {
      try {
        const cfg = await getFtdConfig({ data: { locationId: forLocation } });
        if (ftdLocationRef.current !== forLocation) return; // store changed again while loading
        const s = document.createElement("script");
        s.id = "ftd";
        s.src = cfg.scriptUrl;
        s.setAttribute("security_key", cfg.authToken);
        s.setAttribute("data-tpn", cfg.tpn);
        s.defer = true;
        s.onload = () => {
          if (ftdLocationRef.current === forLocation) setFtdReady(true);
        };
        s.onerror = () => toast.error("Could not load secure card form.");
        document.head.appendChild(s);
      } catch (e) {
        console.error(e);
        if (ftdLocationRef.current === forLocation) ftdLocationRef.current = null;
        toast.error("Card payments are not configured yet.");
      }
    })();
  }, [pay, location]);

  // Load gpay.js + wire up the payment-token callback once Google Pay is
  // selected. The actual "pay" click happens on Google's own button
  // (rendered below), which calls window.getPayementInfo with an encrypted
  // token — we stash it and auto-submit our form, reusing the same
  // order-creation path as card/in-person (see the pay === "googlepay"
  // branch in submit()).
  useEffect(() => {
    if (pay !== "googlepay" || gpayLoadedRef.current) return;
    gpayLoadedRef.current = true;
    window.getPayementInfo = (token) => {
      googlePayTokenRef.current = token;
      formRef.current?.requestSubmit();
    };
    (async () => {
      try {
        const cfg = await getGooglePayConfig();
        setGpayConfig(cfg);
        const s = document.createElement("script");
        s.id = "gpay";
        s.src = cfg.scriptUrl;
        s.defer = true;
        s.onload = () => setGpayReady(true);
        s.onerror = () => toast.error("Could not load Google Pay.");
        document.head.appendChild(s);
      } catch (e) {
        console.error(e);
        toast.error("Google Pay is not configured yet.");
      }
    })();
  }, [pay]);

  // Loyalty: load points balance
  useEffect(() => {
    if (!auth.authed || !auth.userId) {
      setLoyaltyBalance(0);
      return;
    }
    (async () => {
      const { data } = await supabase.rpc("loyalty_balance", { _user_id: auth.userId! } as never);
      setLoyaltyBalance(typeof data === "number" ? data : 0);
    })();
  }, [auth.authed, auth.userId]);

  // Track checkout_started once on mount
  useEffect(() => {
    void track("checkout_started", {
      props: { subtotal, itemCount: cart.reduce((n, l) => n + l.quantity, 0) },
      locationId: location,
      orderType,
    });
    void import("@/lib/tracking").then((m) =>
      m.trackBeginCheckout({ value: subtotal, numItems: cart.reduce((n, l) => n + l.quantity, 0) }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPromo = async () => {
    if (!promoInput.trim()) return;
    setPromoChecking(true);
    const itemIds = Array.from(new Set(cart.map((l) => l.itemId)));
    const { data, error } = await supabase.rpc("validate_promo", {
      _code: promoInput.trim(),
      _user_id: auth.userId ?? null,
      _customer_phone: phone.trim() || null,
      _subtotal: subtotal,
      _item_ids: itemIds,
    } as never);
    setPromoChecking(false);
    if (error) return toast.error(error.message);
    const r = data as { ok: boolean; message?: string } & Record<string, unknown>;
    if (!r.ok) {
      setPromo(null);
      return toast.error(r.message || "Invalid code");
    }
    setPromo({
      id: r.id as string,
      code: r.code as string,
      discount_type: r.discount_type as "percent" | "fixed" | "bogo",
      discount_value: Number(r.discount_value) || 0,
      bogo_buy_item_id: (r.bogo_buy_item_id as string | null) ?? null,
      bogo_get_item_id: (r.bogo_get_item_id as string | null) ?? null,
    });
    toast.success(`${r.code} applied`);
  };

  // Geocode the typed address (debounced) and match against polygon zones
  useEffect(() => {
    if (orderType !== "delivery" || address.trim().length < 5 || zip.length !== 5) {
      setGeo(null);
      setGeoError(null);
      return;
    }
    let cancelled = false;
    setGeoLoading(true);
    setGeoError(null);
    const handle = setTimeout(async () => {
      try {
        const r = await geocodeAddress({ data: { address: `${address.trim()}, ${zip}` } });
        if (cancelled) return;
        if (r.ok) {
          setGeo({ lat: r.lat, lng: r.lng });
          setGeoError(null);
        } else {
          setGeo(null);
          setGeoError(r.message);
        }
      } catch {
        if (!cancelled) {
          setGeo(null);
          setGeoError("Couldn't look up that address.");
        }
      } finally {
        if (!cancelled) setGeoLoading(false);
      }
    }, 700);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [orderType, address, zip]);

  const matchedZone = useMemo(() => {
    if (orderType !== "delivery" || !geo) return undefined;
    return zones.find((z) => pointInPolygon(geo, z.polygon));
  }, [orderType, geo, zones]);

  const otherLocation = useMemo(() => LOCATIONS.find((l) => l.id !== location), [location]);
  const otherMatchedZone = useMemo(() => {
    if (orderType !== "delivery" || !geo || matchedZone) return undefined;
    return otherZones.find((z) => pointInPolygon(geo, z.polygon));
  }, [orderType, geo, matchedZone, otherZones]);

  const deliveryFee = orderType === "delivery" ? (matchedZone?.fee ?? 0) : 0;

  const tipAmount = useMemo(() => {
    if (orderType !== "delivery") return 0;
    if (tipMode === "none") return 0;
    if (tipMode === "custom") {
      const n = parseFloat(tipCustom);
      return isNaN(n) || n < 0 ? 0 : +n.toFixed(2);
    }
    return +(subtotal * tipPreset).toFixed(2);
  }, [orderType, tipMode, tipPreset, tipCustom, subtotal]);

  const promoDiscount = useMemo(() => {
    if (!promo) return 0;
    if (promo.discount_type === "percent") {
      return +((subtotal * promo.discount_value) / 100).toFixed(2);
    }
    if (promo.discount_type === "fixed") {
      return +Math.min(subtotal, promo.discount_value).toFixed(2);
    }
    if (promo.discount_type === "bogo") {
      // Find the cheapest unit price among lines matching the "get" item with qty>=1,
      // requires at least one of the buy item in cart.
      const hasBuy = cart.some((l) => l.itemId === promo.bogo_buy_item_id && l.quantity >= 1);
      if (!hasBuy) return 0;
      const getLines = cart.filter((l) => l.itemId === promo.bogo_get_item_id && l.quantity >= 1);
      if (!getLines.length) return 0;
      const cheapest = Math.min(...getLines.map((l) => l.unitPrice));
      return +cheapest.toFixed(2);
    }
    return 0;
  }, [promo, cart, subtotal]);

  const maxRewards = maxRewardsRedeemable(loyaltyBalance, subtotal);
  const effectiveRewards = Math.min(rewardsToUse, maxRewards);
  const loyaltyDiscount = discountForRewards(effectiveRewards);
  const discounts = +Math.min(subtotal, promoDiscount + loyaltyDiscount).toFixed(2);
  const discountedSubtotal = +(subtotal - discounts).toFixed(2);
  // Spread any discount proportionally across taxable and non-taxable lines
  // so a promo/loyalty credit doesn't change what fraction of the order is
  // taxable — then tax only the taxable share of what's left.
  const discountRatio = subtotal > 0 ? discountedSubtotal / subtotal : 1;
  const discountedTaxableSubtotal = +(taxableSubtotal * discountRatio).toFixed(2);
  const tax = +(discountedTaxableSubtotal * 0.06625).toFixed(2);
  const cardFee = pay === "in-person" ? 0 : +((discountedSubtotal + deliveryFee) * 0.03).toFixed(2);
  const total = +(discountedSubtotal + deliveryFee + tax + tipAmount + cardFee).toFixed(2);

  const canPayInPerson = orderType === "pickup" && subtotal < PAY_IN_PERSON_THRESHOLD;
  const zoneOk = orderType !== "delivery" || (!!matchedZone && subtotal >= matchedZone.minimum);
  const minShortfall = orderType === "delivery" && matchedZone ? matchedZone.minimum - subtotal : 0;

  // Hours validation: ASAP requires online ordering open right now.
  // Scheduled requires the chosen time to fall inside online ordering hours and outside closure dates.
  const checkTime = (d: Date): { ok: boolean; reason?: string } => {
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const closure = closures.find((c) => c.start_date <= ymd && c.end_date >= ymd);
    if (closure) {
      const isReopenDay = closure.end_date === ymd && closure.reopen_time;
      if (!isReopenDay) return { ok: false, reason: "We're closed on that date." };
      const [rh, rm] = closure.reopen_time!.split(":").map(Number);
      const mins = d.getHours() * 60 + d.getMinutes();
      if (mins < rh * 60 + rm) {
        return { ok: false, reason: `We reopen at ${closure.reopen_time!.slice(0, 5)} that day.` };
      }
      // At/after reopen time — fall through to the normal hours check below.
    }
    const row = onlineHours.find((r) => r.day_of_week === d.getDay());
    if (!row || row.is_closed || !row.open_time || !row.close_time) {
      return { ok: false, reason: "We're not accepting online orders that day." };
    }
    const [oh, om] = row.open_time.split(":").map(Number);
    const [ch, cm] = row.close_time.split(":").map(Number);
    const mins = d.getHours() * 60 + d.getMinutes();
    const openMins = oh * 60 + om;
    const closeMins = ch * 60 + cm;
    if (mins < openMins || mins > closeMins) {
      return {
        ok: false,
        reason: `Online ordering for that day runs ${row.open_time.slice(0, 5)}–${row.close_time.slice(0, 5)}.`,
      };
    }
    return { ok: true };
  };

  const scheduleCheck = useMemo(() => {
    if (whenType !== "schedule") return { ok: true } as { ok: boolean; reason?: string };
    if (!scheduledTime) return { ok: false, reason: "Pick a date and time." };
    const d = new Date(scheduledTime);
    if (isNaN(d.getTime())) return { ok: false, reason: "Invalid time." };
    if (d.getTime() < Date.now()) return { ok: false, reason: "Pick a future time." };
    return checkTime(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whenType, scheduledTime, onlineHours, closures]);

  const asapCheck = useMemo(() => {
    if (whenType !== "asap") return { ok: true } as { ok: boolean; reason?: string };
    if (onlineHours.length === 0) return { ok: true };
    return checkTime(new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whenType, onlineHours, closures]);

  const valid =
    (whenType === "schedule" || !closedToday) &&
    asapCheck.ok &&
    scheduleCheck.ok &&
    name.trim().length > 1 &&
    /^[\d\s()+-]{7,}$/.test(phone) &&
    (orderType === "pickup" || (address.trim().length > 5 && zoneOk));

  // (Re)render the Google Pay button whenever it's ready or the total
  // changes, so the confirmation sheet the customer sees always matches the
  // current cart total (tip changes, promo entry, etc.). Placed after
  // `total`/`valid` are declared above since the dependency array below is
  // evaluated immediately at render time, not deferred like the callback
  // body — referencing them earlier in the component would be a genuine
  // temporal-dead-zone error, not just a lint nit.
  useEffect(() => {
    if (!gpayReady || !gpayConfig || pay !== "googlepay" || !valid) return;
    const container = document.getElementById("ipospays-gpay-btn");
    if (!container || typeof window.initializeGooglePay !== "function") return;
    container.innerHTML = "";
    try {
      window.initializeGooglePay(
        {
          countryCode: "US",
          currencyCode: "USD",
          totalPriceStatus: "FINAL",
          totalPrice: total.toFixed(2),
        },
        gpayConfig.merchantId,
        gpayConfig.mode,
        {
          buttonColor: "default",
          buttonType: "plain",
          buttonRadius: 24,
          buttonLocale: "en",
          buttonHeight: "48px",
          buttonWidth: "100%",
        },
      );
    } catch (e) {
      console.error(e);
      toast.error("Could not load the Google Pay button.");
    }
  }, [gpayReady, gpayConfig, pay, total, valid]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || !location) return;
    setSubmitting(true);

    const orderNumber = `KN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const orderId = crypto.randomUUID();
    let paymentMeta: Record<string, unknown> = {};
    // notes is a "|"-joined list of key:value segments (see also tablet.tsx's
    // parseTip/setDeliveryChoice, which read the same protocol). Strip "|"
    // and newlines from the customer's free text so it can't inject extra
    // segments or spoof one of the other prefixes.
    const cleanOrderNote = orderNote
      .trim()
      .replace(/\|/g, ",")
      .replace(/\r?\n+/g, " / ")
      .slice(0, 300);
    const cleanGiftMessage = giftMessage
      .trim()
      .replace(/\|/g, ",")
      .replace(/\r?\n+/g, " / ")
      .slice(0, 250);

    // Server-side delivery-area guard. The client zone check above is only a
    // UI affordance — re-verify the address against the saved polygons before
    // taking any payment so an out-of-area order can never be created.
    if (orderType === "delivery") {
      const zoneCheck = await verifyDeliveryZone({
        data: {
          address: `${address.trim()}, ${zip}`,
          locationId: location,
          subtotal,
        },
      }).catch(() => ({ ok: false as const, message: "Couldn't verify your delivery address." }));
      if (!zoneCheck.ok) {
        toast.error(zoneCheck.message);
        setSubmitting(false);
        return;
      }
    }

    // Scheduled deliveries: ask Google how long the drive really takes at
    // that time, so the driver is sent to pick up early enough. Done before
    // payment; a failure just means no estimate is stored and the default
    // pickup lead is used everywhere, so it can never block the order.
    let driverPickupAt: string | null = null;
    if (orderType === "delivery" && whenType === "schedule" && scheduledTime) {
      const estimate = await estimateDriverPickup({
        data: {
          locationId: location,
          address: `${address.trim()}, ${zip}`,
          scheduledTime: new Date(scheduledTime).toISOString(),
        },
      }).catch(() => null);
      driverPickupAt = estimate?.pickupIso ?? null;
    }

    // Re-price the order server-side. This is the source of truth for every

    // dollar amount from here on — the client-computed `subtotal`/`tax`/`total`
    // above exist only to render a responsive UI while shopping and must never
    // be used for the actual charge or the order row.
    const pricing = await priceCart({
      data: {
        locationId: location,
        orderType: orderType ?? "pickup",
        lines: cart.map((l) => ({
          itemId: l.itemId,
          quantity: l.quantity,
          modifierOptionIds: l.modifiers.flatMap((m) => m.options.map((o) => o.id)),
          notes: l.notes,
        })),
        promoCode: promo?.code ?? null,
        userId: auth.userId ?? null,
        customerPhone: phone.trim() || null,
        rewardsToUse,
        payMethod: pay,
        deliveryZoneId: orderType === "delivery" ? (matchedZone?.id ?? null) : null,
        tipAmount,
      },
    }).catch((e) => ({
      ok: false as const,
      message: e instanceof Error ? e.message : "Couldn't price your order.",
    }));

    if (!pricing.ok) {
      toast.error(pricing.message || "Couldn't verify pricing. Please refresh and try again.");
      setSubmitting(false);
      return;
    }

    // If what we're about to charge differs meaningfully from what the
    // customer saw on screen, don't silently charge the different number —
    // most likely a price changed underneath them (rare), but it's also the
    // shape a tampering attempt would take. Refresh and make them confirm.
    if (Math.abs(pricing.total - total) > 0.02) {
      void reportSystemAlert({
        kind: "checkout_price_mismatch",
        message: `Displayed total $${total.toFixed(2)} did not match server-verified total $${pricing.total.toFixed(2)}`,
        locationId: location,
        locationName: loc?.name,
        orderNumber,
        details: { customer: name.trim(), phone: phone.trim() },
      });
      toast.error(
        "Prices changed since you started checkout. Please review your order and try again.",
      );
      setSubmitting(false);
      return;
    }

    try {
      if (pay === "card") {
        if (!ftdReady || ftdLocationRef.current !== location || typeof window.postData !== "function") {
          toast.error("Card form is still loading. Please wait a moment.");
          setSubmitting(false);
          return;
        }
        // Autofill/paste can leave spaces, dashes or MM/YYYY in the fields,
        // which iPOSpays rejects (FTD_001 / FTD_004). Clean them up and catch
        // obvious mistakes before handing off to the widget.
        const cardError = sanitizeAndValidateCardFields();
        if (cardError) {
          toast.error(cardError);
          setSubmitting(false);
          return;
        }
        const tok = await window.postData();
        const paymentTokenId = tok?.payment_token_id ?? tok?.paymentTokenId;
        if (!paymentTokenId) {
          // The FTD widget didn't hand back a token. This is almost always
          // iPOSpays itself rejecting the card client-side (bad checksum,
          // expired, etc.) — but it can also mean the widget returned an
          // error shape we're not expecting (config/version issue on their
          // end). Log + report the raw response so real failures are
          // diagnosable instead of a black box.
          console.error("FTD tokenization returned no token:", tok);
          toast.error("Card details are invalid. Please check and try again.");
          void reportSystemAlert({
            kind: "payment_failed",
            message: `FTD tokenization returned no payment_token_id: ${JSON.stringify(tok).slice(0, 500)}`,
            locationId: location,
            locationName: loc?.name,
            orderNumber,
            details: { customer: name.trim(), phone: phone.trim() },
          });
          setSubmitting(false);
          return;
        }
        const res = await chargeWithToken({
          data: {
            locationId: location,
            paymentTokenId,
            amountCents: Math.round(pricing.total * 100),
            referenceId: orderNumber,
            invoiceNumber: orderNumber,
          },
        });
        if (!res.ok) {
          toast.error(res.message || "Payment was declined.");
          void reportSystemAlert({
            kind: "payment_failed",
            message: res.message || "Card declined at checkout",
            locationId: location,
            locationName: loc?.name,
            orderNumber,
            details: {
              amountCents: Math.round(pricing.total * 100),
              customer: name.trim(),
              phone: phone.trim(),
            },
          });
          setSubmitting(false);
          return;
        }
        paymentMeta = {
          processor: "ipospays",
          rrn: res.rrn,
          authCode: res.authCode,
          maskedCard: res.maskedCard,
          cardType: res.cardType,
          transactionId: res.transactionId,
        };
      } else if (pay === "googlepay") {
        // The actual "pay" click already happened on Google's own button,
        // which called window.getPayementInfo and auto-submitted this form
        // (see the gpay effect above) — the encrypted token is waiting here.
        const googlePayToken = googlePayTokenRef.current;
        if (!googlePayToken) {
          toast.error("Please complete payment with the Google Pay button above.");
          setSubmitting(false);
          return;
        }
        const res = await chargeWithToken({
          data: {
            locationId: location,
            googlePayToken,
            amountCents: Math.round(pricing.total * 100),
            referenceId: orderNumber,
            invoiceNumber: orderNumber,
          },
        });
        googlePayTokenRef.current = null; // one-time use either way
        if (!res.ok) {
          toast.error(res.message || "Payment was declined.");
          void reportSystemAlert({
            kind: "payment_failed",
            message: res.message || "Google Pay declined at checkout",
            locationId: location,
            locationName: loc?.name,
            orderNumber,
            details: {
              amountCents: Math.round(pricing.total * 100),
              customer: name.trim(),
              phone: phone.trim(),
            },
          });
          setSubmitting(false);
          return;
        }
        paymentMeta = {
          processor: "ipospays",
          method: "googlepay",
          rrn: res.rrn,
          authCode: res.authCode,
          maskedCard: res.maskedCard,
          cardType: res.cardType,
          transactionId: res.transactionId,
        };
      }
    } catch (err) {
      console.error(err);
      toast.error("Payment failed. Please try a different card.");
      void reportSystemAlert({
        kind: "payment_failed",
        message: err instanceof Error ? err.message : "Unknown payment error",
        locationId: location,
        locationName: loc?.name,
        orderNumber,
      });
      setSubmitting(false);
      return;
    }

    const { error } = await supabase.from("orders").insert({
      id: orderId,
      order_number: orderNumber,
      user_id: auth.userId,
      location_id: location,
      order_type: orderType ?? "pickup",
      customer_name: name.trim(),
      customer_phone: phone.trim(),
      customer_email: email.trim() || null,
      delivery_address: orderType === "delivery" ? `${address.trim()}, ${zip}` : null,
      when_type: whenType,
      scheduled_time:
        whenType === "schedule" && scheduledTime ? new Date(scheduledTime).toISOString() : null,
      payment_method: pay,
      subtotal: pricing.subtotal,
      delivery_fee: pricing.deliveryFee,
      tax: pricing.tax,
      card_fee: pricing.cardFee,
      total: pricing.total,
      items: pricing.lineItems,
      utensils_requested: utensilsRequested,
      notes: [
        cleanOrderNote ? `note:${cleanOrderNote}` : null,
        isGift ? "gift:1" : null,
        isGift && cleanGiftMessage ? `giftmsg:${cleanGiftMessage}` : null,
        `tip:${pricing.tipAmount.toFixed(2)}`,
        driverPickupAt ? pickupNoteSegment(driverPickupAt) : null,
        `sms:${smsConsent ? 1 : 0}`,
        pricing.promo
          ? `promo:${pricing.promo.code}(-${pricing.promo.discountAmount.toFixed(2)})`
          : null,
        pricing.loyaltyDiscount ? `loyalty:-${pricing.loyaltyDiscount.toFixed(2)}` : null,
        Object.keys(paymentMeta).length ? JSON.stringify(paymentMeta) : null,
      ]
        .filter(Boolean)
        .join(" | "),
    });

    if (error) {
      console.error(error);
      toast.error(
        pay === "card"
          ? "Payment captured but order could not be saved. Please call us."
          : "Could not place order. Please try again.",
      );
      void reportSystemAlert({
        kind: "order_save_failed",
        message:
          (pay === "card"
            ? "Card was charged but order DB insert failed: "
            : "Order DB insert failed: ") + (error?.message ?? "unknown"),
        locationId: location,
        locationName: loc?.name,
        orderNumber,
        details: { customer: name.trim(), phone: phone.trim(), total: pricing.total },
      });
      setSubmitting(false);
      return;
    }

    const data = { id: orderId, order_number: orderNumber };

    sessionStorage.setItem(
      "kn-last-order",
      JSON.stringify({
        orderId: data.order_number,
        name,
        email: email.trim() || null,
        location: loc?.name,
        locationId: location,
        orderType,
        whenType,
        scheduledTime,
        pay,
        total: pricing.total,
        tip: pricing.tipAmount,
        items: pricing.lineItems,
      }),
    );
    clearCart();

    // Record promo redemption via trusted server fn (best-effort)
    if (pricing.promo) {
      void recordPromoRedemption({
        data: {
          promoCodeId: pricing.promo.id,
          orderId: data.id,
          discountAmount: pricing.promo.discountAmount,
          customerPhone: phone.trim() || null,
          userId: auth.userId ?? null,
        },
      }).catch((e) => console.error("Promo redemption save failed:", e));
    }
    // Loyalty: server-side compute (validates ownership + balance, prevents tampering)
    if (auth.userId) {
      const { recordLoyaltyForOrder } = await import("@/lib/loyalty.functions");
      void recordLoyaltyForOrder({
        data: { orderId: data.id, rewardsRedeemed: pricing.rewardsUsed },
      }).catch((e) => console.error("Loyalty record failed:", e));
    }

    // Mark abandoned cart as recovered & track conversion
    void markCartRecovered(data.id);
    void track("checkout_completed", {
      props: {
        orderId: data.id,
        orderNumber: data.order_number,
        total: pricing.total,
        subtotal: pricing.subtotal,
        itemCount: cart.reduce((n, l) => n + l.quantity, 0),
      },
      locationId: location,
      orderType,
    });

    // Fire-and-forget SMS status update to the customer (only with consent).
    // The one-time opt-in confirmation text (if this is the first message to
    // this phone number) is sent server-side inside sendOrderStatusSms.
    if (phone.trim() && smsConsent) {
      sendOrderStatusSms({
        data: {
          to: phone.trim(),
          status: "received",
          orderNumber: data.order_number,
          customerName: name.trim(),
          orderType: orderType ?? "pickup",
          locationName: loc?.name,
        },
      }).catch((e) => console.error("SMS send failed:", e));
    }

    // Record both consents by phone number (independent of the order
    // itself — this is a standing preference, not an order-level flag).
    // The transactional flag also lives in this order's notes for the
    // kitchen ticket / dispatch logic above; this call is what makes the
    // number reachable by future marketing blasts and keeps the one-time
    // opt-in confirmation tracking consistent with signup and the
    // standalone /sms-opt-in page.
    if (phone.trim() && smsConsent) {
      void subscribeToSmsUpdates({
        data: {
          phone: phone.trim(),
          transactionalConsent: smsConsent,
          marketingConsent: false,
          source: "checkout",
        },
      }).catch((e) => console.error("subscribeToSmsUpdates failed:", e));
    }

    // Fire-and-forget order confirmation email (only if the customer gave an email)
    if (email.trim()) {
      supabase.functions
        .invoke("send-order-confirmation", {
          body: {
            to: email.trim(),
            orderNumber: data.order_number,
            customerName: name.trim(),
            locationName: loc?.name,
            orderType: orderType ?? "pickup",
            deliveryAddress: orderType === "delivery" ? `${address.trim()}, ${zip}` : null,
            whenType,
            scheduledTime:
              whenType === "schedule" && scheduledTime
                ? new Date(scheduledTime).toISOString()
                : null,
            items: pricing.lineItems.map((l) => ({
              name: l.name,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
            })),
            subtotal: pricing.subtotal,
            deliveryFee: orderType === "delivery" ? pricing.deliveryFee : null,
            tax: pricing.tax,
            tip: pricing.tipAmount || null,
            total: pricing.total,
          },
        })
        .then(({ error: e }) => e && console.error("Order confirmation email failed:", e))
        .catch((e) => console.error("Order confirmation email failed:", e));
    }

    // Fire-and-forget staff alert
    sendStaffNewOrderAlert({
      data: {
        orderNumber: data.order_number,
        customerName: name.trim(),
        orderType: orderType ?? "pickup",
        locationName: loc?.name,
        total: pricing.total,
        whenType,
        scheduledTime: whenType === "schedule" ? scheduledTime : null,
        itemCount: cart.reduce((n, l) => n + l.quantity, 0),
      },
    }).catch((e) => console.error("Staff alert failed:", e));

    // Dispatch ASAP delivery orders immediately. Scheduled deliveries are quoted
    // closer to pickup time by the scheduled re-quote job.
    if (orderType === "delivery" && whenType === "asap" && location === "glen-rock") {
      // Glen Rock: accept + send to Shipday from the cloud (no tablet needed).
      void import("@/lib/cloud-accept.functions")
        .then((m) => m.cloudAcceptOrder({ data: { orderId: data.id } }))
        .catch((e) => console.error("Cloud accept failed:", e));
    } else if (orderType === "delivery" && whenType === "asap") {
      dispatchShipday({
        data: {
          orderNumber: data.order_number,
          locationId: location,
          customerName: name.trim(),
          customerPhone: phone.trim(),
          customerEmail: email.trim() || null,
          deliveryAddress: `${address.trim()}, ${zip}`,
          total: pricing.total,
          subtotal: pricing.subtotal,
          tax: pricing.tax,
          tip: pricing.tipAmount,
          deliveryFee: pricing.deliveryFee,
          notes: cleanOrderNote || null,
          items: pricing.lineItems.map((l) => ({
            name: l.name,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
          })),
        },
      })
        .then((r) => {
          if (r.ok) {
            supabase
              .from("orders")
              .update({
                shipday_order_id: r.shipdayOrderId,
                shipday_tracking_url: r.trackingUrl,
                quoted_delivery_fee: pricing.deliveryFee,
              })
              .eq("id", data.id)
              .then(({ error: e }) => e && console.error("Shipday persist failed:", e));
          } else {
            console.error("Shipday dispatch failed:", r.message);
            void reportSystemAlert({
              kind: "shipday_dispatch_failed",
              message: r.message || "Shipday dispatch returned not-ok",
              locationId: location,
              locationName: loc?.name,
              orderNumber: data.order_number,
              orderId: data.id,
            });
          }
        })
        .catch((e) => {
          console.error("Shipday dispatch error:", e);
          void reportSystemAlert({
            kind: "shipday_dispatch_failed",
            message: e instanceof Error ? e.message : "Shipday dispatch threw",
            locationId: location,
            locationName: loc?.name,
            orderNumber: data.order_number,
            orderId: data.id,
          });
        });
    }

    navigate({ to: "/confirmation/$orderId", params: { orderId: data.order_number } });
  };

  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-6">
      <Link
        to="/cart"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="size-4" /> Back to cart
      </Link>
      <h1 className="mt-4 font-display text-4xl font-black sm:text-5xl">Checkout</h1>

      {closedToday && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4" />
          <div>
            <strong>{loc?.name} is closed today.</strong> {closedToday}. Online ordering is paused.
          </div>
        </div>
      )}

      <form
        ref={formRef}
        onSubmit={submit}
        className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px] lg:items-start"
      >
        <div className="space-y-6">
          <Section title="Contact">
            <Field label="Full name" value={name} onChange={setName} required />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Phone" value={phone} onChange={setPhone} required />
              <Field label="Email (optional)" value={email} onChange={setEmail} type="email" />
            </div>
            <div className="flex items-start gap-2 mt-2">
              <Checkbox
                id="smsConsent"
                checked={smsConsent}
                onCheckedChange={(checked) => setSmsConsent(checked === true)}
              />
              <label htmlFor="smsConsent" className="text-sm text-muted-foreground leading-snug">
                I agree to receive order status text messages (order received, ready for pickup, out
                for delivery) from The Kosher Nosh at the number provided. Message frequency varies.
                Msg &amp; data rates may apply. Reply STOP to opt out, HELP for help. Consent is not
                a condition of purchase.{" "}
                <Link to="/privacy" className="underline">
                  Privacy Policy
                </Link>{" "}
                ·{" "}
                <Link to="/terms" className="underline">
                  Terms
                </Link>
              </label>
            </div>
          </Section>

          <Section title="Notes for your order">
            <textarea
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              aria-label="Notes for your order"
              maxLength={300}
              rows={2}
              placeholder="Ring the bell, leave at the door, call on arrival, etc."
              className="w-full rounded-xl border border-border bg-background p-3 text-sm outline-none focus:border-primary"
            />
            <p className="text-[11px] text-muted-foreground">
              This prints on the kitchen ticket
              {orderType === "delivery" ? " and goes to your driver" : ""}. For notes on a specific
              item (allergies, extra sauce), use "Special instructions" on that item's page instead.
            </p>
            <div className="flex items-start gap-2 mt-2">
              <Checkbox
                id="utensilsRequested"
                checked={utensilsRequested}
                onCheckedChange={(checked) => setUtensilsRequested(checked === true)}
              />
              <label htmlFor="utensilsRequested" className="text-sm text-muted-foreground leading-snug">
                Please include plastic cutlery and napkins
              </label>
            </div>
            <div className="flex items-start gap-2 mt-2">
              <Checkbox
                id="isGift"
                checked={isGift}
                onCheckedChange={(checked) => setIsGift(checked === true)}
              />
              <label htmlFor="isGift" className="text-sm text-muted-foreground leading-snug">
                This order is a gift — no prices will be printed on the slip
              </label>
            </div>
            {isGift && (
              <textarea
                value={giftMessage}
                onChange={(e) => setGiftMessage(e.target.value)}
                aria-label="Gift card message"
                maxLength={250}
                rows={3}
                placeholder="Message for the gift card (optional), e.g. Mazel tov! Love, the Cohens"
                className="mt-2 w-full rounded-xl border border-border bg-background p-3 text-sm outline-none focus:border-primary"
              />
            )}
          </Section>

          {orderType === "delivery" ? (
            <Section title="Delivery address">
              {savedAddresses.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    Saved addresses
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {savedAddresses.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setSelectedAddrId(a.id);
                          setAddress(
                            `${a.address_line1}${a.address_line2 ? `, ${a.address_line2}` : ""}, ${a.city}, ${a.state}`,
                          );
                          setZip(a.zip);
                        }}
                        className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                          selectedAddrId === a.id
                            ? "border-primary bg-primary/5"
                            : "border-border bg-card hover:border-primary"
                        }`}
                      >
                        <div className="font-semibold">{a.label}</div>
                        <div className="text-muted-foreground">
                          {a.address_line1}, {a.city} {a.zip}
                        </div>
                      </button>
                    ))}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Or enter a new address below.
                  </div>
                </div>
              )}
              <Field
                label="Street address"
                value={address}
                onChange={setAddress}
                placeholder="123 Main St, Apt 4"
                required
              />
              <Field
                label="ZIP code"
                value={zip}
                onChange={(v) => setZip(v.replace(/\D/g, "").slice(0, 5))}
                placeholder="07452"
                required
              />
              {geoLoading && address.trim().length >= 5 && zip.length === 5 && (
                <p className="text-xs text-muted-foreground">Checking delivery area…</p>
              )}
              {!geoLoading && geo && !matchedZone && otherMatchedZone && otherLocation && (
                <div className="rounded-md border border-primary/40 bg-primary/5 p-3 text-xs space-y-2">
                  <p>
                    Your address is outside our {loc?.name} delivery area, but our{" "}
                    {otherLocation.name} location can deliver to you ({fmt(otherMatchedZone.fee)}{" "}
                    fee · {fmt(otherMatchedZone.minimum)} min).
                  </p>
                  <button
                    type="button"
                    className="inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                    onClick={() => {
                      setLocation(otherLocation.id);
                      toast.success(`Switched to ${otherLocation.name}`);
                    }}
                  >
                    Switch to {otherLocation.name}
                  </button>
                </div>
              )}
              {!geoLoading && geo && !matchedZone && !otherMatchedZone && (
                <p className="text-xs text-destructive">
                  Sorry — that address is outside our delivery area from {loc?.name}
                  {otherLocation ? ` or ${otherLocation.name}` : ""}. Try pickup instead.
                </p>
              )}
              {!geoLoading && geoError && address.trim().length >= 5 && zip.length === 5 && (
                <p className="text-xs text-destructive">{geoError}</p>
              )}
              {matchedZone && !zoneOk && (
                <p className="text-xs text-destructive">
                  ${minShortfall.toFixed(2)} below the {fmt(matchedZone.minimum)} delivery minimum
                  for {matchedZone.name}.
                </p>
              )}
              {matchedZone && zoneOk && (
                <p className="text-xs text-muted-foreground">
                  {matchedZone.name}: {fmt(matchedZone.fee)} fee · {fmt(matchedZone.minimum)}{" "}
                  minimum.
                </p>
              )}
            </Section>
          ) : (
            <Section title="Pickup time">
              <div className="grid grid-cols-2 gap-2">
                <Pill active={whenType === "asap"} onClick={() => setWhenType("asap")}>
                  ASAP · ~15 min
                </Pill>
                <Pill active={whenType === "schedule"} onClick={() => setWhenType("schedule")}>
                  Schedule
                </Pill>
              </div>
              {whenType === "schedule" && (
                <input
                  type="datetime-local"
                  aria-label="Scheduled date and time"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary"
                />
              )}
              {whenType === "asap" && !asapCheck.ok && (
                <p className="text-xs text-destructive">
                  {asapCheck.reason} Pick "Schedule" to order for later.
                </p>
              )}
              {whenType === "schedule" && scheduledTime && !scheduleCheck.ok && (
                <p className="text-xs text-destructive">{scheduleCheck.reason}</p>
              )}
            </Section>
          )}

          {orderType === "delivery" && (
            <Section title="Tip your driver">
              <p className="text-xs text-muted-foreground">
                100% of tips go directly to your delivery driver.
              </p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {TIP_PRESETS.map((p) => (
                  <Pill
                    key={p}
                    active={tipMode === "preset" && tipPreset === p}
                    onClick={() => {
                      setTipMode("preset");
                      setTipPreset(p);
                    }}
                  >
                    {Math.round(p * 100)}%
                  </Pill>
                ))}
                <Pill active={tipMode === "custom"} onClick={() => setTipMode("custom")}>
                  Custom
                </Pill>
                <Pill active={tipMode === "none"} onClick={() => setTipMode("none")}>
                  No tip
                </Pill>
              </div>
              {tipMode === "custom" && (
                <input
                  value={tipCustom}
                  onChange={(e) => setTipCustom(e.target.value.replace(/[^\d.]/g, ""))}
                  inputMode="decimal"
                  aria-label="Custom tip amount"
                  placeholder="$ amount"
                  className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
                />
              )}
            </Section>
          )}

          <Section title="Promo code & rewards">
            {promo ? (
              <div className="flex items-center justify-between rounded-xl border border-primary/40 bg-primary/5 p-3 text-sm">
                <div className="flex items-center gap-2">
                  <Tag className="size-4 text-primary" />
                  <div>
                    <div className="font-bold">{promo.code} applied</div>
                    <div className="text-xs text-muted-foreground">
                      {promo.discount_type === "bogo"
                        ? "Buy 1, get 1 free"
                        : promo.discount_type === "percent"
                          ? `${promo.discount_value}% off`
                          : `$${promo.discount_value.toFixed(2)} off`}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPromo(null);
                    setPromoInput("");
                  }}
                  className="text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-destructive"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                  aria-label="Promo code"
                  placeholder="Enter promo code"
                  className="flex-1 rounded-xl border border-border bg-background px-3 py-2.5 text-sm uppercase outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={applyPromo}
                  disabled={promoChecking || !promoInput.trim()}
                  className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-40"
                >
                  {promoChecking ? "Checking…" : "Apply"}
                </button>
              </div>
            )}

            {auth.authed && maxRewards > 0 && (
              <div className="mt-1 rounded-xl border border-border bg-background p-3 text-sm">
                <div className="flex items-center gap-1.5 font-bold">
                  <Gift className="size-4 text-primary" /> Loyalty rewards
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Balance: <strong>{loyaltyBalance} pts</strong> · {POINTS_PER_REWARD} pts = $
                  {REWARD_VALUE} off
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {Array.from({ length: maxRewards + 1 }, (_, i) => i).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRewardsToUse(n)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        rewardsToUse === n
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border text-muted-foreground hover:border-primary"
                      }`}
                    >
                      {n === 0 ? "None" : `−$${n * REWARD_VALUE} (${n * POINTS_PER_REWARD} pts)`}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {auth.authed && maxRewards === 0 && (
              <p className="text-xs text-muted-foreground">
                You have {loyaltyBalance} pts. Earn 1 pt per $1 — redeem {POINTS_PER_REWARD} pts for
                ${REWARD_VALUE} off.
              </p>
            )}
            {!auth.authed && (
              <p className="text-xs text-muted-foreground">
                <Link to="/login" className="font-semibold text-primary underline">
                  Sign in
                </Link>{" "}
                to earn 1 point per $1 spent ({POINTS_PER_REWARD} pts = ${REWARD_VALUE} off).
              </p>
            )}
          </Section>

          <Section title="Payment">
            <div className="grid gap-2 sm:grid-cols-2">
              <PayOption
                icon={<CreditCard className="size-4" />}
                active={pay === "card"}
                onClick={() => setPay("card")}
              >
                Credit / Debit Card
              </PayOption>
              {/* Google Pay is fully wired up (gpay.js, chargeWithToken
                  googlePayToken path, all working end-to-end in TEST mode)
                  but temporarily hidden while Ari's Google Pay Business
                  Console account is pending review. Re-enable by uncommenting
                  this PayOption once GOOGLE_MERCHANT_ID/GOOGLE_PAY_MODE are
                  set for real and the account is approved — no other code
                  changes needed. */}
              {/* <PayOption
                icon={<Wallet className="size-4" />}
                active={pay === "googlepay"}
                onClick={() => setPay("googlepay")}
              >
                Google Pay
              </PayOption> */}
              {/* Apple Pay is not wired to any payment SDK yet — no wallet
                  button, no tokenization, no charge path. Hidden until real
                  Apple Pay integration is built (domain verification, JS API,
                  encryptedCardData/ApplePay support in chargeWithToken). */}
              {canPayInPerson && (
                <PayOption
                  icon={<Wallet className="size-4" />}
                  active={pay === "in-person"}
                  onClick={() => setPay("in-person")}
                >
                  Pay in person at {loc?.name}
                </PayOption>
              )}
              {orderType === "pickup" && !canPayInPerson && (
                <PayOption
                  icon={<Wallet className="size-4" />}
                  active={pay === "in-person"}
                  onClick={() => setPay("in-person")}
                >
                  Pay with cash at pickup
                </PayOption>
              )}
            </div>
            {pay !== "in-person" && (
              <p className="text-xs text-muted-foreground">
                A 3% card processing fee applies on online payments.
              </p>
            )}

            {pay === "card" && (
              <div className="mt-2 rounded-xl border border-border bg-background p-4">
                <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  <Lock className="size-3.5" /> Secure card details
                </div>
                <div className="grid gap-3">
                  <input
                    id="ccnumber"
                    placeholder="Card number"
                    autoComplete="cc-number"
                    inputMode="numeric"
                    maxLength={19}
                    onInput={(e) => {
                      e.currentTarget.value = normalizeCardNumber(e.currentTarget.value);
                    }}
                    onBlur={(e) => {
                      e.currentTarget.value = normalizeCardNumber(e.currentTarget.value);
                    }}
                    className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary"
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <input
                      id="ccexpiry"
                      placeholder="MM / YY"
                      autoComplete="cc-exp"
                      inputMode="numeric"
                      maxLength={5}
                      onInput={(e) => {
                        e.currentTarget.value = normalizeExpiry(e.currentTarget.value);
                      }}
                      onBlur={(e) => {
                        e.currentTarget.value = normalizeExpiry(e.currentTarget.value);
                      }}
                      className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary"
                    />

                    <input
                      id="cccvv"
                      placeholder="CVV"
                      autoComplete="cc-csc"
                      inputMode="numeric"
                      maxLength={4}
                      onInput={(e) => {
                        e.currentTarget.value = normalizeCvv(e.currentTarget.value);
                      }}
                      className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none focus:border-primary"
                    />
                  </div>

                </div>
                {!ftdReady && (
                  <p className="mt-2 text-[11px] text-muted-foreground">Loading secure form…</p>
                )}
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Card data is sent directly to iPOSpays. We never see or store it.
                </p>
              </div>
            )}

            {pay === "googlepay" && (
              <div className="mt-2 rounded-xl border border-border bg-background p-4">
                <div id="ipospays-gpay-btn" className="min-h-[48px]" />
                {!valid && (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    Fill in your name, phone
                    {orderType === "delivery" ? ", and delivery address" : ""} above to continue.
                  </p>
                )}
                {valid && !gpayReady && (
                  <p className="mt-2 text-[11px] text-muted-foreground">Loading Google Pay…</p>
                )}
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Tap the Google Pay button above to confirm payment and place your order.
                </p>
              </div>
            )}
          </Section>
        </div>

        <aside className="rounded-2xl border border-border bg-card p-5 lg:sticky lg:top-24">
          <h2 className="font-display text-xl font-bold">Order summary</h2>
          <ul className="mt-3 space-y-1.5 text-sm">
            {cart.map((l) => (
              <li key={l.lineId} className="flex justify-between gap-3">
                <span className="text-foreground/80">
                  {l.quantity}× {l.name}
                </span>
                <span>{fmt(l.unitPrice * l.quantity)}</span>
              </li>
            ))}
          </ul>
          <div className="my-4 border-t border-border" />
          <Row label="Subtotal" value={fmt(subtotal)} />
          {promoDiscount > 0 && (
            <Row label={`Promo (${promo?.code})`} value={`−${fmt(promoDiscount)}`} />
          )}
          {loyaltyDiscount > 0 && <Row label="Loyalty reward" value={`−${fmt(loyaltyDiscount)}`} />}
          {orderType === "delivery" && <Row label="Delivery fee" value={fmt(deliveryFee)} />}
          <Row label="Tax" value={fmt(tax)} />
          {tipAmount > 0 && <Row label="Tip" value={fmt(tipAmount)} />}
          {cardFee > 0 && <Row label="Card processing (3%)" value={fmt(cardFee)} />}
          <div className="mt-2 border-t border-border pt-2">
            <Row label="Total" value={fmt(total)} bold />
          </div>
          {pay === "googlepay" ? (
            <p className="mt-5 rounded-full border border-border bg-background px-5 py-3 text-center text-sm font-semibold text-muted-foreground">
              Use the Google Pay button above to place your order · {fmt(total)}
            </p>
          ) : (
            <button
              type="submit"
              disabled={!valid || submitting || (pay === "card" && !ftdReady)}
              className="mt-5 w-full rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
            >
              {submitting ? "Processing…" : `Place order · ${fmt(total)}`}
            </button>
          )}
          <p className="mt-3 text-center text-[11px] text-muted-foreground">
            By placing this order you agree to our{" "}
            <Link to="/terms" className="underline hover:text-primary">
              Terms &amp; Conditions
            </Link>{" "}
            and{" "}
            <Link to="/privacy" className="underline hover:text-primary">
              Privacy Policy
            </Link>
            .
          </p>
        </aside>

        {/* iPOSpays FTD requires a submit button with id payButton in scope */}
        <button id="payButton" type="button" className="hidden" aria-hidden />
      </form>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="font-display text-xl font-bold">{title}</h2>
      <div className="mt-4 space-y-3">{children}</div>
    </section>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        {label}
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        type={type}
        required={required}
        placeholder={placeholder}
        className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"
      />
    </label>
  );
}

function Pill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border py-2.5 font-semibold transition text-sm mx-0 px-0 text-center ${
        active
          ? "border-primary bg-primary/5 text-primary"
          : "border-border text-foreground hover:border-primary/50"
      }`}
    >
      {children}
    </button>
  );
}

function PayOption({
  active,
  onClick,
  icon,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition text-center ${
        active
          ? "border-primary bg-primary/5 text-primary"
          : "border-border text-foreground hover:border-primary/50"
      }`}
    >
      <span className={active ? "text-primary" : "text-muted-foreground"}>{icon}</span>
      {children}
    </button>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div
      className={`flex items-center justify-between py-0.5 text-sm ${bold ? "text-base font-bold" : ""}`}
    >
      <span className={bold ? "" : "text-muted-foreground"}>{label}</span>
      <span>{value}</span>
    </div>
  );
}
