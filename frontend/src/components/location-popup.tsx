import type { LocationFeature } from "@/lib/mapbox/utils";
import type { Place } from "@/types";
import { iconMap } from "@/lib/mapbox/utils";
import { cn } from "@/lib/utils";
import {
  LocateIcon,
  MapPin,
  Navigation,
  X,
  Copy,
  ExternalLink,
  Check,
} from "lucide-react";
import { useState } from "react";

import Popup from "@/components/map/map-popup";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { t } from "@/lib/i18n";

interface LocationPopupProps {
  location: LocationFeature;
  onGetDirections: (place: Place) => void;
  onClose: () => void;
}

export function LocationPopup({
  location,
  onGetDirections,
  onClose,
}: LocationPopupProps) {
  const [copied, setCopied] = useState(false);
  const { properties, geometry } = location;
  const [lng, lat] = geometry.coordinates;
  const { name, maki } = properties;
  const address = properties.full_address || properties.address || "";
  const categories = properties.poi_category ?? [];
  const brand = properties.brand?.[0];

  const getIcon = () => {
    for (const key of [maki, ...categories]) {
      const icon = key && iconMap[key.toLowerCase()];
      if (icon) return icon;
    }

    return <LocateIcon className="h-5 w-5" />;
  };

  const copyCoordinates = () => {
    navigator.clipboard?.writeText(`${lat.toFixed(6)}, ${lng.toFixed(6)}`).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => {} // not permitted; the coordinates are on screen
    );
  };

  const openInGoogleMaps = () => {
    window.open(
      `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
      "_blank",
      "noopener"
    );
  };

  return (
    <Popup at={[lng, lat]} offset={28} label={name} onClose={onClose}>
      <div className="w-[min(20rem,calc(100vw-3rem))] bg-white dark:bg-zinc-900/95 backdrop-blur-xl border border-zinc-200 dark:border-zinc-700/50 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="relative bg-linear-to-r from-blue-500/10 to-indigo-500/10 dark:from-blue-600/20 dark:to-purple-600/20 p-4 border-b border-zinc-200 dark:border-zinc-700/50">
          {/* Close button */}
          <button
            onClick={onClose}
            aria-label={t("Close")}
            className="absolute top-2.5 right-2.5 p-2 rounded-full bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-white transition-all"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-start gap-3 pr-8">
            <div className="bg-blue-500/15 dark:bg-blue-500/20 p-2.5 rounded-xl shrink-0 border border-blue-500/20 dark:border-blue-500/30">
              <span className="text-blue-600 dark:text-blue-400">
                {getIcon()}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <h2 data-panel-title tabIndex={-1} className="font-semibold text-zinc-900 dark:text-white text-base leading-tight break-words">
                {name}
              </h2>
              {brand && brand !== name && (
                <p className="text-sm text-blue-600 dark:text-blue-400 font-medium mt-0.5">
                  {brand}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 space-y-3">
          {/* Address */}
          {address && (
            <div className="flex items-start gap-2.5 text-zinc-700 dark:text-zinc-300">
              <MapPin className="w-4 h-4 text-zinc-600 dark:text-zinc-400 mt-0.5 shrink-0" />
              <p className="text-sm leading-relaxed">{address}</p>
            </div>
          )}

          {/* Categories */}
          {categories.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {categories.slice(0, 4).map((category, index) => (
                <Badge
                  key={index}
                  className="bg-zinc-100 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700/50 text-xs capitalize px-2 py-0.5 font-normal"
                >
                  {category}
                </Badge>
              ))}
              {categories.length > 4 && (
                <Badge className="bg-zinc-100 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700/50 text-xs px-2 py-0.5">
                  +{categories.length - 4}
                </Badge>
              )}
            </div>
          )}

          {/* Coordinates with actions */}
          <div className="flex items-center justify-between pt-2 border-t border-zinc-200/80 dark:border-zinc-700/50">
            <span className="text-xs text-zinc-600 dark:text-zinc-400 font-mono">
              {lat.toFixed(5)}, {lng.toFixed(5)}
            </span>
            <div className="flex gap-1">
              <button
                onClick={copyCoordinates}
                className={cn(
                  "p-2 rounded-lg transition-all",
                  copied
                    ? "text-emerald-700 dark:text-emerald-400 bg-emerald-500/10"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                )}
                title={t("Copy coordinates")}
                aria-label={copied ? t("Coordinates copied") : t("Copy coordinates")}
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                onClick={openInGoogleMaps}
                className="p-2 rounded-lg text-zinc-600 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-all"
                title={t("Open in Google Maps")}
                aria-label={t("Open in Google Maps, in a new tab")}
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Get Directions Button */}
        <div className="p-4 pt-0">
          <Button
            onClick={() => onGetDirections({ name, coordinates: [lng, lat] })}
            className="w-full bg-blue-600 font-medium text-white hover:bg-blue-700"
            size="lg"
          >
            <Navigation className="mr-2 size-4" />
            {t("Get directions")}
          </Button>
        </div>
      </div>
    </Popup>
  );
}
