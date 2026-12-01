"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isMapPostalCode, type PropertyCommuneIndex } from "@/lib/property-communes";

type Props = {
  id: string;
  postalCode: string;
  city: string;
  postalLabel: string;
  cityLabel: string;
  postalError?: string;
  cityError?: string;
  autofill?: boolean;
  onPostalCodeChange: (value: string) => void;
  onCityChange: (value: string) => void;
};

export function ContactPostalCityFields({
  id, postalCode, city, postalLabel, cityLabel, postalError, cityError, onPostalCodeChange, onCityChange, autofill = true,
}: Props) {
  const code = postalCode.trim();
  const validCode = isMapPostalCode(code);
  const [lookup, setLookup] = useState<{ code: string; cities: string[] | null } | null>(null);
  const suggestedCity = useRef<string | null>(null);
  const cities = lookup?.code === code ? lookup.cities : undefined;
  const fillCity = useEffectEvent((name: string) => {
    if (!autofill || city.trim()) return;
    suggestedCity.current = name;
    onCityChange(name);
  });

  useEffect(() => {
    if (!validCode) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ codes: code });
    void fetch(`/api/admin/properties/communes?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Recherche indisponible");
        const { index }: { index: PropertyCommuneIndex } = await response.json();
        if (controller.signal.aborted) return;
        const names = [...new Set((index[code] ?? []).map(({ name }) => name))]
          .sort((first, second) => first.localeCompare(second, "fr"));
        setLookup({ code, cities: names });
        if (names.length === 1) fillCity(names[0]);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLookup({ code, cities: null });
      });
    return () => controller.abort();
  }, [code, validCode]);

  const hint = validCode && (
    cities === undefined ? "Recherche des communes…" :
      cities === null ? "Recherche indisponible. Saisissez la commune." :
        cities.length === 0 ? "Aucune commune trouvée. Saisissez la commune." :
          cities.length > 1 ? "Plusieurs communes correspondent à ce code postal." : ""
  );

  return (
    <>
      <div className="grid content-start gap-2">
        <Label htmlFor={`${id}-postal`}>{postalLabel}</Label>
        <Input
          id={`${id}-postal`}
          inputMode="numeric"
          maxLength={16}
          value={postalCode}
          onChange={(event) => {
            const nextCode = event.target.value;
            if (nextCode.trim() !== code && suggestedCity.current === city) {
              suggestedCity.current = null;
              onCityChange("");
            }
            onPostalCodeChange(nextCode);
          }}
          className="h-11 rounded-xl"
          aria-invalid={Boolean(postalError)}
          aria-describedby={postalError ? `${id}-postal-error` : undefined}
        />
        {postalError ? <p id={`${id}-postal-error`} className="text-sm text-red-700">{postalError}</p> : null}
      </div>
      <div className="grid min-w-0 content-start gap-2">
        <Label htmlFor={`${id}-city`}>{cityLabel}</Label>
        <Input
          id={`${id}-city`}
          list={cities?.length ? `${id}-cities` : undefined}
          maxLength={250}
          value={city}
          onChange={(event) => {
            const name = event.target.value;
            suggestedCity.current = cities?.includes(name) ? name : null;
            onCityChange(name);
          }}
          className="h-11 rounded-xl"
          aria-invalid={Boolean(cityError)}
          aria-describedby={cityError ? `${id}-city-error` : hint ? `${id}-city-hint` : undefined}
        />
        {cities?.length ? (
          <datalist id={`${id}-cities`}>
            {cities.map((name) => <option key={name} value={name} />)}
          </datalist>
        ) : null}
        {hint ? <p id={`${id}-city-hint`} role="status" className="text-sm text-[var(--crm-riviera-text-secondary)]">{hint}</p> : null}
        {cityError ? <p id={`${id}-city-error`} className="text-sm text-red-700">{cityError}</p> : null}
      </div>
    </>
  );
}
