"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Check, MessageCircle, Minus, Plus, RefreshCw, ShieldCheck, Truck, Wallet, type LucideIcon } from "lucide-react";
import { effectivePrice, quantityCap, variantChoiceRequired } from "@/lib/erp/product-utils";
import { cartActions } from "@/store/cart";
import { MAX_LINE_QTY } from "@/lib/utils/cart-math";
import { formatLkr } from "@/lib/utils/money";
import { KokoInstalment } from "./koko-instalment";
import { PreorderForm } from "./preorder-form";
import { Price } from "./price";
import { useVariantChoice } from "./variant-choice";
import { WishlistButton } from "./wishlist-button";

export interface PanelProduct {
  id: string;
  slug: string;
  name: string;
  sku?: string;
  image?: string;
  price: number;
  salePrice?: number | null;
  available: boolean;
  purchasableQuantity: number;
  variants: { key: string; label: string; sku?: string; price?: number; salePrice?: number | null; available: boolean; purchasableQuantity: number }[];
}

/** One delivery / payment fact under the buy buttons. Only facts the store really offers are passed in. */
function Assurance({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 py-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface text-ink">
        <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold leading-5 text-ink">{title}</span>
        <span className="block text-[13px] leading-5 text-muted">{children}</span>
      </span>
    </li>
  );
}

export function PurchasePanel({ product, offerNames = {}, deliveryCharge, cod = false, compact = false, onAdded, deliveryTime, warranty, whatsapp, installments = 0 }: { product: PanelProduct; offerNames?: Record<string, string>; deliveryCharge?: number; cod?: boolean; compact?: boolean; onAdded?: () => void; deliveryTime?: string; warranty?: string; whatsapp?: string; installments?: number }) {
  const router = useRouter();
  const mustChoose = variantChoiceRequired(product.variants.length);
  const only = product.variants.length === 1 ? product.variants[0].key : "";
  const shared = useVariantChoice();
  const [localKey, setLocalKey] = useState(mustChoose ? "" : only);
  const variantKey = shared?.variantKey ?? localKey;
  const setVariantKey = shared?.setVariantKey ?? setLocalKey;
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [showBar, setShowBar] = useState(false);
  const lock = useRef(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLFieldSetElement>(null);

  const variant = product.variants.find((v) => v.key === variantKey);
  const chosen = !mustChoose || Boolean(variant);
  const price = variant?.price ?? product.price;
  const salePrice = variant ? variant.salePrice : product.salePrice;
  const stock = variant ? variant.purchasableQuantity : product.purchasableQuantity;
  const maxQty = quantityCap(stock, MAX_LINE_QTY);
  const purchasable = chosen && product.available && (variant ? variant.available : true);
  // Nothing of this product is in stock: it can be pre-ordered (a request staff follow up; no online payment).
  const preorderable = !product.available;

  const unit = useMemo(() => effectivePrice({ price, salePrice }), [price, salePrice]);
  const sku = variant?.sku ?? product.sku;

  useEffect(() => {
    const el = actionsRef.current;
    if (compact || !el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setShowBar(!entry.isIntersecting), { threshold: 0.2 });
    observer.observe(el);
    return () => observer.disconnect();
  }, [compact]);

  useEffect(() => {
    if (compact) return;
    // Pad the whole page (not just <main>) so the footer and back-to-top button stay reachable above the fixed bar.
    const main = document.body;
    if (!main) return;
    const narrow = window.matchMedia("(max-width: 1023px)").matches;
    main.style.paddingBottom = showBar ? (narrow ? "calc(5.75rem + env(safe-area-inset-bottom))" : "5rem") : "";
    return () => {
      main.style.paddingBottom = "";
    };
  }, [showBar, compact]);

  function choose(key: string) {
    setVariantKey(key);
    const next = product.variants.find((v) => v.key === key);
    const cap = quantityCap(next?.purchasableQuantity ?? product.purchasableQuantity, MAX_LINE_QTY);
    setQty((q) => Math.min(q, cap));
    setAdded(false);
  }

  function add() {
    if (lock.current || !purchasable || (mustChoose && !variant)) return false;
    lock.current = true;
    cartActions.add({
      productId: product.id,
      variantKey,
      slug: product.slug,
      name: product.name,
      sku: variant?.sku ?? product.sku,
      variantLabel: variant?.label,
      image: product.image,
      unitPrice: unit,
      quantity: qty,
    });
    setAdded(true);
    onAdded?.();
    window.setTimeout(() => {
      lock.current = false;
      setAdded(false);
    }, 2000);
    return true;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <Price price={price} salePrice={salePrice} large offerName={offerNames[variantKey] ?? offerNames[""]} />
        <WishlistButton className="shrink-0" item={{ productId: product.id, slug: product.slug, name: product.name, image: product.image, price: unit }} />
      </div>
      {purchasable && <KokoInstalment price={unit} parts={installments} className="-mt-3 text-[13px] text-muted" />}

      {product.variants.length > 0 && (
        <fieldset ref={optionsRef} className="scroll-mt-28">
          <legend className="label">Options{variant ? <span className="font-normal text-muted">: {variant.label}</span> : null}</legend>
          <div className="flex flex-wrap gap-2">
            {product.variants.map((v) => (
              <label
                key={v.key}
                className={`flex min-h-10 cursor-pointer items-center rounded-full border px-4 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-600 ${
                  v.key === variantKey ? "border-brand-500 bg-brand-50 font-semibold text-ink" : "border-border bg-bg hover:border-ink"
                } ${v.available ? "" : "cursor-not-allowed opacity-50"}`}
              >
                <input type="radio" name="variant" value={v.key} checked={v.key === variantKey} disabled={!v.available} onChange={() => choose(v.key)} className="sr-only" />
                {v.label}
                {!v.available && <span className="ml-2 text-xs">(unavailable)</span>}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-border py-3 text-sm">
        <p
          className={`inline-flex items-center gap-2 font-semibold ${purchasable ? "text-success" : mustChoose && !variant ? "text-ink" : "text-danger"}`}
          data-testid="availability"
        >
          <span aria-hidden className={`h-2 w-2 rounded-full ${purchasable ? "bg-success" : mustChoose && !variant ? "bg-muted" : "bg-danger"}`} />
          {mustChoose && !variant ? "Select an option to continue" : purchasable ? "Available" : "Out of stock"}
        </p>
        {purchasable && stock > 0 && stock < MAX_LINE_QTY && <p className="font-medium text-warn">Only {stock} available.</p>}
        {sku ? <p className="ml-auto text-xs text-muted">SKU: {sku}</p> : null}
      </div>

      {preorderable ? (
        <div ref={actionsRef}>
          {compact ? (
            <Link href={`/products/${product.slug}#preorder`} className="btn-primary btn-lg w-full">
              <CalendarClock className="h-4 w-4" aria-hidden /> Pre-order
            </Link>
          ) : (
            <PreorderForm productId={product.id} productName={product.name} whatsapp={whatsapp} />
          )}
        </div>
      ) : (
      <div ref={actionsRef} className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex h-12 w-fit items-center rounded-md border border-border bg-bg" role="group" aria-label="Quantity">
          <button type="button" className="btn-ghost px-3" aria-label="Decrease quantity" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}>
            <Minus className="h-4 w-4" aria-hidden />
          </button>
          <span className="w-10 text-center text-sm font-semibold" aria-live="polite" data-testid="qty">{qty}</span>
          <button type="button" className="btn-ghost px-3" aria-label="Increase quantity" disabled={qty >= maxQty} onClick={() => setQty((q) => Math.min(maxQty, q + 1))}>
            <Plus className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="flex flex-1 gap-3">
          <button type="button" className="btn-primary btn-lg min-w-0 flex-1 whitespace-nowrap" disabled={!purchasable || added} onClick={add}>
            {added ? <><Check className="h-4 w-4" aria-hidden /> Added to cart</> : "Add to cart"}
          </button>
          {!compact && <button
            type="button"
            className="btn-dark btn-lg min-w-0 flex-1 whitespace-nowrap"
            disabled={!purchasable || added}
            onClick={() => {
              if (add()) router.push("/checkout");
            }}
          >
            Buy now
          </button>}
        </div>
      </div>
      )}
      {!compact && whatsapp ? (
        <a href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(`Hi, I'd like to ask about ${product.name}`)}`} target="_blank" rel="noopener noreferrer" className="btn btn-secondary w-full">
          <MessageCircle className="h-4 w-4 text-success" aria-hidden /> Ask about this product on WhatsApp
        </a>
      ) : null}
      {!compact && <ul className="grid divide-y divide-border rounded-2xl border border-border px-3 text-sm sm:grid-cols-2 sm:divide-y-0 sm:[&>li:nth-child(n+3)]:border-t sm:[&>li:nth-child(n+3)]:border-border" aria-label="Delivery and payment">
        {cod ? <Assurance icon={Wallet} title="Cash on delivery available">Pay when your order arrives</Assurance> : null}
        <Assurance icon={Truck} title={`Delivery ${deliveryTime ?? ""}`.trim()}>
          {deliveryCharge != null ? `${formatLkr(deliveryCharge)} · ` : ""}<Link href="/shipping-policy" className="underline underline-offset-2 hover:text-ink">Shipping policy</Link>
        </Assurance>
        <Assurance icon={ShieldCheck} title="Warranty">{warranty || "Warranty support available"}</Assurance>
        <Assurance icon={RefreshCw} title="Returns">
          <Link href="/returns-policy" className="underline underline-offset-2 hover:text-ink">Returns policy</Link>
        </Assurance>
      </ul>}
      {showBar && !compact ? (
        <div className="pb-safe fixed inset-x-0 bottom-0 z-40 !m-0 border-t border-border bg-bg/95 px-3 pt-3 shadow-overlay backdrop-blur">
          <div className="mx-auto flex max-w-lg items-center gap-2 lg:max-w-[100rem] lg:gap-4 lg:px-7">
            {product.image && (
              // eslint-disable-next-line @next/next/no-img-element -- small picture for the sticky bar
              <img src={product.image} alt="" width={44} height={44} className="hidden h-11 w-11 shrink-0 rounded-md border border-border bg-white object-contain lg:block" />
            )}
            <p className="hidden min-w-0 flex-1 truncate text-sm font-semibold text-ink lg:block">{product.name}</p>
            <p className="min-w-0 flex-1 truncate text-base font-semibold tabular-nums text-ink lg:flex-none">{formatLkr(unit)}</p>
            {preorderable ? (
              // Out of stock: the bar offers the pre-order form instead of dead buy buttons.
              <a href="#preorder" className="btn-primary shrink-0 px-5">
                Pre-order
              </a>
            ) : mustChoose && !variant ? (
              // A variant product cannot be added until an option is chosen: take the shopper to the options instead of a dead button.
              <button type="button" className="btn-dark shrink-0 px-5" onClick={() => optionsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                Select option
              </button>
            ) : (
              <>
                <button type="button" className="btn-primary shrink-0 px-4" disabled={!purchasable || added} aria-label={added ? `${product.name} added to cart` : `Add ${product.name} to cart`} onClick={add}>
                  {added ? "Added" : (<><span className="min-[375px]:hidden">Add</span><span className="hidden min-[375px]:inline">Add to cart</span></>)}
                </button>
                <button
                  type="button"
                  className="btn-dark shrink-0 px-4"
                  disabled={!purchasable || added}
                  aria-label={`Buy ${product.name} now`}
                  onClick={() => {
                    if (add()) router.push("/checkout");
                  }}
                >
                  Buy now
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}

      <div role="status" aria-live="polite" className="-mt-2 text-sm">
        {added && !compact && (
          <Link href="/cart" className="font-semibold text-brand-600 underline">
            View cart
          </Link>
        )}
      </div>
    </div>
  );
}
