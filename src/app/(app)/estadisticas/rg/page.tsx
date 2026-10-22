import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth-helpers";
import { CASA_LABEL, esCasa } from "@/lib/casa";
import { municipiosDisponibles, distritosDisponibles } from "@/lib/casillas-query";
import {
  obtenerResumenRg,
  type FiltrosResumenRg,
  type ResumenRg,
  type ResultadoResumenRg,
} from "@/lib/resumen-rg";
import { formatTipoCasilla } from "@/lib/tipo-casilla";
import { formatNumero } from "@/lib/utils";
import { ResumenRgControles } from "@/components/estadisticas/resumen-rg-controles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";

export const metadata = { title: "Resumen de RG" };

type Params = {
  municipio?: string;
  distrito?: string;
  casa?: string;
  buscar?: string;
  varias?: string;
  orden?: string;
  dir?: string;
};

/**
 * Reporte "Resumen de RG" (solo Admin general): cuántos RG distintos hay y
 * cuántas casillas tiene cada uno, filtrable sobre todo por municipio.
 * Ver src/lib/resumen-rg.ts. Solo lectura.
 */
export default async function ResumenRgPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const usuario = await requireUser();
  if (usuario.rol !== "ADMIN_GENERAL") {
    redirect("/dashboard");
  }
  const sp = await searchParams;

  const [municipios, distritos] = await Promise.all([
    municipiosDisponibles(usuario),
    distritosDisponibles(usuario),
  ]);

  // Solo se aceptan valores del catálogo (un valor arbitrario en la URL
  // simplemente se ignora).
  const municipio = sp.municipio && municipios.includes(sp.municipio) ? sp.municipio : "";
  const distrito = sp.distrito && distritos.includes(sp.distrito) ? sp.distrito : "";
  const casa = esCasa(sp.casa) ? sp.casa : "";
  const buscar = (sp.buscar ?? "").trim().slice(0, 100);
  const varias = sp.varias === "1";
  const orden = sp.orden === "nombre" ? "nombre" : "casillas";
  const dir: "asc" | "desc" =
    sp.dir === "asc" || sp.dir === "desc" ? sp.dir : orden === "casillas" ? "desc" : "asc";

  const filtros: FiltrosResumenRg = {
    municipio: municipio || undefined,
    distrito: distrito || undefined,
    casa: casa || undefined,
    buscar: buscar || undefined,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Resumen de RG</h1>
          <p className="text-sm text-muted-foreground">
            Cuántos RG hay y cuántas casillas tiene cada uno
            {municipio ? ` · ${municipio}` : " · todo el estado"}.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/estadisticas">
            <ArrowLeft className="h-4 w-4" />
            Estadísticas
          </Link>
        </Button>
      </div>

      <ResumenRgControles
        municipios={municipios}
        distritos={distritos}
        municipio={municipio}
        distrito={distrito}
        casa={casa}
        buscar={buscar}
        varias={varias}
        orden={orden}
        dir={dir}
      />

      <Suspense
        key={JSON.stringify({ ...filtros, varias, orden, dir })}
        fallback={
          <Card>
            <CardContent className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Spinner className="h-5 w-5" />
              Calculando el resumen…
            </CardContent>
          </Card>
        }
      >
        <Resumen
          usuario={usuario}
          filtros={filtros}
          varias={varias}
          orden={orden}
          dir={dir}
          municipioSeleccionado={municipio}
        />
      </Suspense>
    </div>
  );
}

async function Resumen({
  usuario,
  filtros,
  varias,
  orden,
  dir,
  municipioSeleccionado,
}: {
  usuario: Awaited<ReturnType<typeof requireUser>>;
  filtros: FiltrosResumenRg;
  varias: boolean;
  orden: "nombre" | "casillas";
  dir: "asc" | "desc";
  municipioSeleccionado: string;
}) {
  const r = await obtenerResumenRg(usuario, filtros);

  const lista = (varias ? r.rgs.filter((rg) => rg.totalCasillas > 1) : r.rgs).sort((a, b) => {
    let cmp =
      orden === "nombre" ? a.nombre.localeCompare(b.nombre) : a.totalCasillas - b.totalCasillas;
    if (cmp === 0) cmp = a.nombre.localeCompare(b.nombre);
    return dir === "asc" ? cmp : -cmp;
  });

  return (
    <div className="space-y-6">
      <Tarjetas r={r} />

      {!municipioSeleccionado && r.porMunicipio.length > 1 && (
        <PorMunicipio r={r} />
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            RG {varias ? "con más de una casilla" : ""}
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              ({formatNumero(lista.length)})
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 sm:px-6">
          {lista.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              {r.totalRg === 0
                ? "Aún no hay RG capturados con estos filtros."
                : "Ningún RG coincide con los filtros."}
            </p>
          ) : (
            <div className="divide-y divide-border" data-testid="resumen-rg-lista">
              {lista.map((rg) => (
                <FilaRg key={rg.id} rg={rg} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Tarjeta({ titulo, valor, detalle }: { titulo: string; valor: string; detalle?: string }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <p className="text-xs font-medium text-muted-foreground">{titulo}</p>
        <p className="text-2xl font-bold text-primary">{valor}</p>
        {detalle && <p className="text-xs text-muted-foreground">{detalle}</p>}
      </CardContent>
    </Card>
  );
}

function Tarjetas({ r }: { r: ResultadoResumenRg }) {
  const promedio = r.totalRg === 0 ? 0 : r.casillasConRg / r.totalRg;
  const porcentaje =
    r.totalCasillas === 0 ? 0 : Math.round((r.casillasConRg / r.totalCasillas) * 100);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tarjeta titulo="RG distintos" valor={formatNumero(r.totalRg)} />
        <Tarjeta
          titulo="Casillas con RG"
          valor={formatNumero(r.casillasConRg)}
          detalle={`de ${formatNumero(r.totalCasillas)} casillas (${porcentaje}%)`}
        />
        <Tarjeta
          titulo="RG con más de una casilla"
          valor={formatNumero(r.rgConVarias)}
          detalle={r.maxCasillas > 1 ? `máximo: ${r.maxCasillas} casillas` : undefined}
        />
        <Tarjeta
          titulo="Promedio de casillas por RG"
          valor={promedio.toLocaleString("es-MX", { maximumFractionDigits: 1 })}
        />
      </div>
      {r.totalRg > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge variant="outline">Con 1 casilla: {formatNumero(r.distribucion.uno)}</Badge>
          <Badge variant="outline">Con 2: {formatNumero(r.distribucion.dos)}</Badge>
          <Badge variant="outline">Con 3: {formatNumero(r.distribucion.tres)}</Badge>
          <Badge variant="outline">Con 4 o más: {formatNumero(r.distribucion.cuatroOMas)}</Badge>
        </div>
      )}
    </div>
  );
}

function PorMunicipio({ r }: { r: ResultadoResumenRg }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Por municipio
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            (toca un municipio para filtrarlo)
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 sm:px-6">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Municipio</TableHead>
                <TableHead className="text-right">RG</TableHead>
                <TableHead className="text-right">Casillas con RG</TableHead>
                <TableHead className="text-right">Casillas</TableHead>
                <TableHead className="text-right">RG con varias</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.porMunicipio.map((m) => (
                <TableRow key={m.municipio}>
                  <TableCell className="font-medium">
                    <Link
                      href={`/estadisticas/rg?municipio=${encodeURIComponent(m.municipio)}`}
                      className="text-primary hover:underline"
                    >
                      {m.municipio}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right">{formatNumero(m.totalRg)}</TableCell>
                  <TableCell className="text-right">{formatNumero(m.casillasConRg)}</TableCell>
                  <TableCell className="text-right">{formatNumero(m.totalCasillas)}</TableCell>
                  <TableCell className="text-right">{formatNumero(m.rgConVarias)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Un RG con casillas en varios municipios cuenta en cada uno de ellos.
        </p>
      </CardContent>
    </Card>
  );
}

function FilaRg({ rg }: { rg: ResumenRg }) {
  return (
    <details className="group py-3">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-sm font-medium text-foreground">{rg.nombre}</p>
          <p className="text-xs text-muted-foreground">
            Tel. {rg.telefono} · {rg.municipios.join(", ")}
          </p>
          <div className="flex flex-wrap gap-1 pt-0.5">
            {rg.casas.map((c) => (
              <Badge key={c} variant="secondary">
                {CASA_LABEL[c]}
              </Badge>
            ))}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <Badge variant={rg.totalCasillas > 1 ? "default" : "outline"}>
            {rg.totalCasillas} {rg.totalCasillas === 1 ? "casilla" : "casillas"}
          </Badge>
          <p className="mt-1 text-xs text-muted-foreground group-open:hidden">Ver casillas</p>
          <p className="mt-1 hidden text-xs text-muted-foreground group-open:block">Ocultar</p>
        </div>
      </summary>
      <ul className="mt-2 space-y-1 rounded-md bg-secondary/50 p-2 text-xs">
        {rg.casillas.map((c) => (
          <li key={c.id} className="flex flex-wrap justify-between gap-2">
            <Link href={`/casillas/${c.id}`} className="font-medium text-primary hover:underline">
              Sección {c.seccion} · {formatTipoCasilla(c.tipoCasilla)}
            </Link>
            <span className="text-muted-foreground">
              {c.municipio} · {c.distritoLocal} · {CASA_LABEL[c.casa]}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
