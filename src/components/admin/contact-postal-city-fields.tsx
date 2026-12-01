"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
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
  onPostalCodeChange: (value: string) => void;
  onCityChange: (value: string) => void;
};

export function ContactPostalCityFields({
  id, postalCode, city, postalLabel, cityLabel, postalError, cityError, onPostalCodeChange, onCityChange,
}: Props) {
  const code = postalCode.trim();
  const validCode = isMapPostalCode(code);
  const [lookup, setLookup] = useState<{ code: string; cities: string[] | null } | null>(null);
  const cityRevision = useRef(0);
  const postalEdit = useRef<{ code: string; cityRevision: number } | null>(null);
  const suggestion = useRef<{ code: string; name: string } | null>(null);
  const cities = lookup?.code === code ? lookup.cities : undefined;
  const onlyCity = cities?.length === 1 ? cities[0] : undefined;

  function chooseCity(name: string) {
    cityRevision.current += 1;
    suggestion.current = { code, name };
    onCityChange(name);
  }

  const applyLookup = useEffectEvent((postalCode: string, names: string[]) => {
    const edit = postalEdit.current;
    if (edit?.code !== postalCode || edit.cityRevision !== cityRevision.current) return;
    if (names.length === 1) {
      if (city !== names[0]) chooseCity(names[0]);
    } else if (suggestion.current && suggestion.current.code !== postalCode && suggestion.current.name === city && !names.includes(city)) {
      suggestion.current = null;
      onCityChange("");
    }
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
        applyLookup(code, names);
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
      ""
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
            if (nextCode.trim() !== code) postalEdit.current = { code: nextCode.trim(), cityRevision: cityRevision.current };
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
          maxLength={250}
          value={city}
          onChange={(event) => {
            cityRevision.current += 1;
            suggestion.current = null;
            onCityChange(event.target.value);
          }}
          className="h-11 rounded-xl"
          aria-invalid={Boolean(cityError)}
          aria-describedby={cityError ? `${id}-city-error` : hint ? `${id}-city-hint` : undefined}
        />
        {cities && cities.length > 1 && (
          <div className="grid gap-1">
            <Label htmlFor={`${id}-cities`}>Communes proposées</Label>
            <select
              id={`${id}-cities`}
              aria-label={`Communes proposées — ${cityLabel}`}
              value={cities.includes(city) ? city : ""}
              onChange={(event) => chooseCity(event.target.value)}
            >
              <option value="" disabled>Choisir une commune</option>
              {cities.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
        )}
        {onlyCity && onlyCity !== city && (
          <Button type="button" variant="outline" className="h-auto min-h-11 w-fit whitespace-normal" onClick={() => chooseCity(onlyCity)}>
            Utiliser {onlyCity}
          </Button>
        )}
        {hint ? <p id={`${id}-city-hint`} role="status" className="text-sm text-[var(--crm-riviera-text-secondary)]">{hint}</p> : null}
        {cityError ? <p id={`${id}-city-error`} className="text-sm text-red-700">{cityError}</p> : null}
      </div>
    </>
  );
}
