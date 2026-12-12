import React from "react";
import { optimizedUrl } from "../lib/imageVariants";
import { Link } from "react-router-dom";
import { resolveMediaUrl } from "../lib/api";
import { ctaLabel } from "../lib/cta";
import { BANNER_OVERLAY_CLASSES } from "../lib/homepageConfig";

const DEFAULT_PROMO_CARDS = [
  {
    title: "Warm Neutrals",
    subtitle: "Unglazed Clay & Linen Textiles",
    image: "https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?q=80&w=1000&auto=format&fit=crop",
    ctaLabel: "Shop Collection",
    ctaUrl: "/collections/earth-collection"
  },
  {
    title: "Gift Edit",
    kind: "GIFTING",
    subtitle: "Handcrafted Heritage Objects",
    image: "https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?q=80&w=1000&auto=format&fit=crop",
    ctaLabel: "Explore Gifts",
    ctaUrl: "/collections/gifts"
  }
];

// Alignment of the on-image copy block.
const POSITION = {
  LEFT: "items-start justify-end text-left",
  CENTER: "items-center justify-end text-center",
  RIGHT: "items-end justify-end text-right",
};

export default function PromoBanners2Up({ promoCards, layout = "FULL", showSubtitle = false }) {
  const cards = (Array.isArray(promoCards) && promoCards.length ? promoCards : DEFAULT_PROMO_CARDS)
    .filter((card) => card.enabled !== false)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  if (cards.length === 0) return null;
  const split = layout === "SPLIT" && cards.length > 1;
  return (
    <section data-testid="promo-banners" data-layout={split ? "SPLIT" : "FULL"} className="mx-auto w-full max-w-7xl px-4 sm:px-8">
      <div className={split ? "grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6" : "grid grid-cols-1 gap-4 sm:gap-6"}>
        {cards.map((card, idx) => {
          const size = card.imageDimensions;
          // Constrain the card with the artwork so portrait uploads stay compact without side gutters inside it.
          const widthStyle = size ? { "--promo-image-ratio": size.width / size.height } : undefined;
          return (
            <Link
              key={card.id || idx}
              to={card.ctaUrl || "/shop"}
              data-testid="promo-banner"
              style={widthStyle}
              className={`group relative mx-auto grid min-w-0 w-full self-start overflow-hidden rounded-2xl bg-charcoal focus-visible:outline-2 focus-visible:outline-offset-4 ${widthStyle ? "sm:w-[min(100%,calc(var(--promo-image-ratio)*min(78svh,760px)))]" : ""}`}
            >
              <picture className="col-start-1 row-start-1 self-center">
                {card.mobileImage && <source media="(max-width: 767px)" srcSet={optimizedUrl(resolveMediaUrl(card.mobileImage))} {...card.mobileDimensions} />}
                <img
                  src={optimizedUrl(resolveMediaUrl(card.image || card.mobileImage))}
                  {...card.imageDimensions}
                  alt={card.imageAlt || card.title}
                  loading="lazy"
                  className="block h-auto w-full"
                />
              </picture>
              <div data-testid="promo-banner-overlay" data-align={card.textAlign || "LEFT"} className={`relative col-start-1 flex min-w-0 flex-col ${card.mobileImage ? "row-start-1" : "row-start-2 sm:row-start-1"} bg-gradient-to-t ${BANNER_OVERLAY_CLASSES[card.overlayStrength] || BANNER_OVERLAY_CLASSES.MEDIUM} px-6 pb-5 pt-8 sm:px-12 sm:pb-6 sm:pt-12 lg:px-20 ${POSITION[card.textAlign] || POSITION.LEFT} text-white [text-shadow:0_1px_20px_rgba(0,0,0,0.4)]`}>
                {card.eyebrow && (
                  <span className="mb-3 text-[11px] font-medium uppercase tracking-[0.3em] text-white/90">{card.eyebrow}</span>
                )}
                {card.title && (
                  <h3 className="max-w-xl font-serif-display text-3xl font-light leading-[1.1] tracking-[-0.01em] text-balance text-white sm:text-4xl lg:text-5xl">{card.title}</h3>
                )}
                {showSubtitle && card.subtitle && (
                  <p data-testid="promo-banner-subtitle" className="mt-3 line-clamp-2 max-w-sm text-sm font-light leading-relaxed text-white/85">{card.subtitle}</p>
                )}
                <span
                  data-testid="promo-banner-cta"
                  className="mt-6 min-h-11 inline-flex items-center gap-3 border border-white/85 px-7 py-3 text-[11px] font-medium uppercase tracking-[0.2em] text-white transition-colors group-hover:bg-white group-hover:text-charcoal"
                >
                  {ctaLabel(card.ctaLabel, "Shop Now")}
                  <span aria-hidden="true" className="transition-transform group-hover:translate-x-1">&rarr;</span>
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
