"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Search, ArrowDown, ArrowUp, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";

const TODOS = "__todos__";

const ORDEN_OPCIONES = [
  { value: "casillas", label: "Nº de casillas" },
  { value: "nombre", label: "Nombre" },
] as const;

/**
 * Controles del reporte "Resumen de RG". El municipio es el filtro
 * principal (va primero y destacado); además: distrito local, casa,
 * búsqueda por nombre/teléfono del RG, "solo RG con varias casillas" y
 * orden. Todo va en la URL — la página es de servidor.
 */
export function ResumenRgControles({
  municipios,
  distritos,
  municipio,
  distrito,
  casa,
  buscar,
  varias,
  orden,
  dir,
}: {
  municipios: string[];
  distritos: string[];
  municipio: string;
  distrito: string;
  casa: string;
  buscar: string;
  varias: boolean;
  orden: string;
  dir: "asc" | "desc";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [texto, setTexto] = useState(buscar);
  // Estado local para que la casilla responda al instante, sin esperar a
  // que termine la navegación.
  const [soloVarias, setSoloVarias] = useState(varias);

  function actualizar(cambios: Record<string, string | undefined>) {
    const nuevos = new URLSearchParams(searchParams.toString());
    for (const [clave, valor] of Object.entries(cambios)) {
      if (valor) nuevos.set(clave, valor);
      else nuevos.delete(clave);
    }
    startTransition(() => router.push(`${pathname}?${nuevos.toString()}`));
  }

  const hayFiltros = Boolean(municipio || distrito || casa || buscar || varias);

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-3" aria-busy={isPending}>
      <div className="space-y-1.5">
        <Label className="text-sm font-semibold">Municipio</Label>
        <Select
          value={municipio || TODOS}
          onValueChange={(v) => actualizar({ municipio: v === TODOS ? undefined : v })}
        >
          <SelectTrigger className="sm:w-80" aria-label="Municipio">
            <SelectValue placeholder="Municipio" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos los municipios</SelectItem>
            {municipios.map((m) => (
              <SelectItem key={m} value={m}>
                {m}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="space-y-1.5">
          <Label className="text-xs">Distrito local</Label>
          <Select
            value={distrito || TODOS}
            onValueChange={(v) => actualizar({ distrito: v === TODOS ? undefined : v })}
          >
            <SelectTrigger className="sm:w-56" aria-label="Distrito local">
              <SelectValue placeholder="Distrito local" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos los distritos</SelectItem>
              {distritos.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs">Casa</Label>
          <div className="flex rounded-md border border-border p-0.5">
            {(
              [
                ["", "Ambas"],
                ["C26", "Casa 26"],
                ["C52", "Casa 52"],
              ] as const
            ).map(([valor, etiqueta]) => (
              <button
                key={etiqueta}
                type="button"
                onClick={() => actualizar({ casa: valor || undefined })}
                className={`rounded px-3 py-1.5 text-sm font-medium transition-colors ${
                  casa === valor
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {etiqueta}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs">Ordenar por</Label>
          <div className="flex items-center gap-2">
            <Select
              value={orden}
              onValueChange={(v) => actualizar({ orden: v === "casillas" ? undefined : v })}
            >
              <SelectTrigger className="w-[150px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ORDEN_OPCIONES.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={dir === "asc" ? "Cambiar a descendente" : "Cambiar a ascendente"}
              onClick={() => actualizar({ dir: dir === "asc" ? "desc" : "asc" })}
            >
              {dir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        <form
          className="flex flex-1 items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            actualizar({ buscar: texto.trim() || undefined });
          }}
        >
          <div className="min-w-[180px] flex-1 space-y-1.5">
            <Label className="text-xs" htmlFor="buscar-rg">
              Buscar RG
            </Label>
            <Input
              id="buscar-rg"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder="Nombre o teléfono"
              autoComplete="off"
            />
          </div>
          <Button type="submit" variant="outline" size="icon" aria-label="Buscar">
            <Search className="h-4 w-4" />
          </Button>
        </form>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={soloVarias}
            onChange={(e) => {
              setSoloVarias(e.target.checked);
              actualizar({ varias: e.target.checked ? "1" : undefined });
            }}
          />
          Solo RG con más de una casilla
        </label>
        {hayFiltros && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setTexto("");
              setSoloVarias(false);
              actualizar({
                municipio: undefined,
                distrito: undefined,
                casa: undefined,
                buscar: undefined,
                varias: undefined,
              });
            }}
          >
            <X className="h-4 w-4" />
            Limpiar filtros
          </Button>
        )}
        {isPending && (
          <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Spinner className="h-3.5 w-3.5" />
            Actualizando…
          </span>
        )}
      </div>
    </div>
  );
}
