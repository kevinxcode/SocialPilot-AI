import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { BookmarkPlus, Globe, Loader2, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardTitle,
  Empty,
  Input,
  Select,
  Textarea,
  useToast,
} from "@/components/ui";
import { useSettings } from "@/hooks/useSettings";
import { db } from "@/services/storage/db";
import { research } from "@/services/content/generate";
import { RESEARCH_KINDS, type ResearchKind } from "@/services/content/prompts";
import { uid } from "@/lib/utils";
import type { Language } from "@/types/models";
import { getActiveBrandId } from "./BrandKnowledge";
import { IDEA_JOB_KEY, jobIsLive, type IdeaJob } from "@/services/content/ideasToQueue";
import { sendToSw } from "@/background/messages";
import { addCommentIdeas } from "@/services/autopilot/commentIdeas";
import type { Platform, Settings } from "@/types/models";
import { ownedBy } from "@/services/projects/scope";
import { fetchText, htmlToPlain, publicUrl, requestOrigins } from "@/services/research/fetchText";
import { LabeledField as Field } from "./StudioFields";

type T = (id: string, en: string) => string;

const KIND_ID: Record<ResearchKind, string> = {
  topics: "Ide topik (buatan AI, bukan tren langsung)",
  themes: "Tema diskusi industri",
  educational: "Daftar topik edukasi",
  painpoints: "Masalah yang dihadapi audiens",
  weekly: "Rencana pemasaran mingguan (7 hari)",
  calendar: "Kalender konten 4 minggu ke depan",
  questions: "Pertanyaan pemancing diskusi",
  competitor: "Analisis konten kompetitor (dari teks/URL Anda)",
};
const KIND_NAMES: Record<string, [string, string]> = {
  topic: ["Riset topik", "Topic research"], trending: ["Tren", "Trending"], "trending-used": ["Tren, sudah dipakai", "Trending, used"],
  topics: ["Topik", "Topics"], themes: ["Tema", "Themes"], educational: ["Edukasi", "Educational"], painpoints: ["Masalah audiens", "Pain points"],
  weekly: ["Mingguan", "Weekly"], calendar: ["Kalender", "Calendar"], questions: ["Pertanyaan", "Questions"], competitor: ["Kompetitor", "Competitor"],
};

async function fetchPublicPage(url: string, t: T): Promise<string> {
  if (!publicUrl(url)) throw new Error(t("Gunakan alamat publik yang lengkap.", "Use a full public address."));
  if (!(await requestOrigins([url]))) throw new Error(t("Izin membaca situs itu tidak diberikan", "Permission to read that site was not granted"));
  try {
    return htmlToPlain(await fetchText(url));
  } catch (e) {
    throw new Error(`${t("Halaman tidak bisa dibaca", "Could not read the page")} (${(e as Error).message})`);
  }
}

export function ResearchPage() {
  const { settings } = useSettings();
  const brandId = useLiveQuery(
    async () => (settings ? ((await getActiveBrandId(settings.activeBrandId)) ?? null) : undefined),
    [settings?.activeBrandId, !!settings],
  );
  if (!settings || brandId === undefined) return <p role="status" className="text-sm">…</p>;
  if (!brandId) return <Empty>{settings.language === "en" ? "Create a project first." : "Buat project terlebih dahulu."}</Empty>;
  return <Ideas key={brandId} brandId={brandId} settings={settings} />;
}

function Ideas({ brandId, settings }: { brandId: string; settings: Settings }) {
  const t: T = (id, en) => (settings.language === "en" ? en : id);
  const toast = useToast();
  const [kind, setKind] = useState<ResearchKind>("topics");
  const [focus, setFocus] = useState("");
  const [language, setLanguage] = useState<Language>(settings.autopilot.language);
  const [source, setSource] = useState("");
  const [url, setUrl] = useState("");
  const [results, setResults] = useState<{ title: string; body: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const ideas =
    useLiveQuery(() => db.ideas.orderBy("createdAt").reverse().filter(ownedBy(brandId, settings.homeProjectId)).toArray(), [brandId, settings.homeProjectId]) ??
    [];
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [qPlatforms, setQPlatforms] = useState<Set<Platform>>(new Set<Platform>(["threads"]));
  const [qComment, setQComment] = useState(false);
  const [removeAfter, setRemoveAfter] = useState(true);
  const [queuing, setQueuing] = useState<number | null>(null);
  const allChecked = ideas.length > 0 && ideas.every((i) => sel.has(i.id));
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const deleteSelected = async () => {
    const ids = ideas.filter((i) => sel.has(i.id)).map((i) => i.id);
    if (!ids.length) return;
    if (!confirm(t(`Hapus ${ids.length} ide tersimpan? Tindakan ini tidak bisa dibatalkan.`, `Delete ${ids.length} saved idea${ids.length > 1 ? "s" : ""}? This cannot be undone.`))) return;
    await db.ideas.bulkDelete(ids);
    setSel(new Set());
    toast(t(`${ids.length} ide dihapus`, `Deleted ${ids.length} ideas`));
  };
  const addToQueue = async () => {
    const ids = ideas.filter((i) => sel.has(i.id)).map((i) => i.id);
    if (!ids.length) return;
    const platforms = [...qPlatforms];
    if (!platforms.length && !qComment) return toast(t("Pilih minimal satu platform", "Pick at least one platform"), "err");
    const parts = [
      platforms.length ? t(`Buat dan jadwalkan ${ids.length * platforms.length} postingan (${ids.length} ide × ${platforms.join(", ")}), dengan jeda minimum di dalam jam autopilot.`, `Generate and schedule ${ids.length * platforms.length} posts (${ids.length} ideas × ${platforms.join(", ")}), spaced by the minimum gap inside the autopilot window.`) : "",
      qComment ? t(`Pakai ${ids.length} ide untuk komentar AI di postingan Threads yang relevan. Komentar terkirim otomatis, maksimal ${settings.comments.dailyLimit} per hari.`, `Use ${ids.length} ideas for AI comments on relevant Threads posts. Comments are sent automatically, within the limit of ${settings.comments.dailyLimit} per day.`) : "",
    ];
    if (!confirm(`${parts.filter(Boolean).join("\n\n")}\n\n${t("Lanjutkan?", "Continue?")}`)) return;
    if (platforms.length) {
      const r = await sendToSw({ type: "queueIdeas", ids, platforms, removeAfter });
      if (!r.ok) return toast(r.message ?? t("Tidak bisa memulai", "Could not start"), "err");
    }
    if (qComment) {
      await addCommentIdeas(ideas.filter((i) => sel.has(i.id)).map((i) => ({ id: i.id, title: i.title, body: i.body })));
      if (!platforms.length && removeAfter) await db.ideas.bulkDelete(ids);
    }
    const blocked = qComment
      ? !settings.comments.enabled ? t("Komentar otomatis nonaktif di Pengaturan", "Automatic comments are off in Settings") : !settings.autopilot.enabled || settings.autopilot.paused ? t("Autopilot nonaktif atau dijeda", "Autopilot is off or paused") : !settings.autopilot.platforms.threads ? t("Threads nonaktif di Autopilot", "Threads is off in Autopilot") : ""
      : "";
    if (blocked) toast(`${t("Ide disimpan untuk komentar, tetapi menunggu", "Ideas saved for comments, but they will wait")}: ${blocked}`, "err");
    else toast(platforms.length ? t("Berjalan di latar belakang. Anda bisa membuka menu lain.", "Running in the background. You can switch menus.") : t("Ide ditambahkan ke daftar komentar", "Ideas added to the comment list"));
    setSel(new Set());
  };

  // Background job progress (survives navigation).
  const [job, setJob] = useState<IdeaJob | null>(null);
  useEffect(() => {
    chrome.storage.local.get(IDEA_JOB_KEY).then((v) => setJob((v[IDEA_JOB_KEY] as IdeaJob) ?? null));
    const on = (ch: Record<string, chrome.storage.StorageChange>) => {
      if (ch[IDEA_JOB_KEY]) setJob(ch[IDEA_JOB_KEY].newValue as IdeaJob);
    };
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, []);
  useEffect(() => {
    const upd = () => setQueuing(jobIsLive(job) ? job!.done : null);
    upd();
    const t = setInterval(upd, 15_000); // a job that stopped making progress (worker restarted) unlocks the button
    return () => clearInterval(t);
  }, [job]);

  const run = async () => {
    if (kind === "competitor" && !source.trim())
      return toast(
        t("Tempel teks kompetitor atau ambil URL publik dahulu", "Paste competitor content or fetch a public URL first"),
        "err",
      );
    setLoading(true);
    try {
      setResults(
        await research(kind, {
          brandId,
          language,
          focus,
          source: url ? `${source}\n\n(Source: ${url})` : source,
        }),
      );
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setLoading(false);
    }
  };
  const fetchUrl = async () => {
    try {
      const text = await fetchPublicPage(url, t);
      setSource(text.slice(0, 12000));
      toast(t(`${text.length} karakter diambil`, `Fetched ${text.length} characters`));
    } catch (e) {
      toast((e as Error).message, "err");
    }
  };
  const saveAll = async () => {
    const have = new Set(ideas.map((i) => i.title.trim().toLowerCase()));
    const fresh = results.filter((r) => !have.has(r.title.trim().toLowerCase()));
    const ref = kind === "competitor" && url ? `

Source: ${url}` : "";
    await db.ideas.bulkAdd(fresh.map((r, i) => ({ id: uid(), brandId, title: r.title, body: r.body + ref, kind, createdAt: Date.now() + i })));
    setResults([]);
    toast(t(`${fresh.length} ide disimpan`, `Saved ${fresh.length} ideas`) + (results.length - fresh.length ? ` (${results.length - fresh.length} ${t("sudah ada", "already saved")})` : ""));
  };
  const save = async (r: { title: string; body: string }) => {
    const ref = kind === "competitor" && url ? `\n\nSource: ${url}` : "";
    await db.ideas.add({
      id: uid(),
      brandId,
      title: r.title,
      body: r.body + ref,
      kind,
      createdAt: Date.now(),
    });
    setResults((rs) => rs.filter((x) => x !== r));
    toast(t("Disimpan sebagai ide konten", "Saved as content idea"));
  };

  return (
    <div className="space-y-4">
      <Card>
        <p className="mb-3 text-[13px] text-muted-foreground">
          {t("Ide ini dibuat AI dari pengetahuan umum dan data project, bukan tren langsung. Untuk topik dengan sumber, buka Riset & Tren. Analisis kompetitor hanya memakai teks atau URL yang Anda berikan.",
            "These ideas are AI-generated from general knowledge and your project data, not live trends. For topics with sources, open Research & Trends. Competitor analysis uses only the text or URL you provide.")}
        </p>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label={t("Jenis ide", "Idea type")}>
            <Select
              value={kind}
              onChange={(e) => setKind(e.target.value as ResearchKind)}
            >
              {Object.entries(RESEARCH_KINDS).map(([k, label]) => (
                <option key={k} value={k}>
                  {t(KIND_ID[k as ResearchKind], label)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="md:col-span-2">
            <Field label={t("Fokus", "Focus")}>
              <Input
                value={focus}
                onChange={(e) => setFocus(e.target.value)}
                placeholder={t("mis. pelanggan baru, jam ramai", "e.g. new customers, busy hours")}
              />
            </Field>
          </div>
          <Field label={t("Bahasa", "Language")}>
            <Select
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
            >
              <option value="id">Indonesia</option>
              <option value="en">English</option>
            </Select>
          </Field>
        </div>
        {kind === "competitor" && (
          <div className="mt-3 space-y-2">
            <div className="flex gap-2">
              <Input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-label={t("URL kompetitor", "Competitor URL")}
                placeholder="https://public-competitor-page.example"
              />
              <Button
                variant="outline"
                onClick={fetchUrl}
                disabled={!/^https?:\/\//.test(url)}
              >
                <Globe className="h-4 w-4" /> {t("Ambil", "Fetch")}
              </Button>
            </div>
            <Textarea
              rows={5}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              aria-label={t("Teks kompetitor", "Competitor text")}
              placeholder={t("…atau tempel postingan kompetitor di sini", "…or paste competitor posts here")}
            />
          </div>
        )}
        <Button className="mt-3" onClick={run} disabled={loading}>
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}{" "}
          {loading ? t("Mencari ide…", "Researching…") : t("Cari ide", "Find ideas")}
        </Button>
      </Card>

      {results.length > 0 && (
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">{results.length} {t("hasil", "results")}</span>
          <Button onClick={saveAll}>
            <BookmarkPlus className="h-4 w-4" /> {t("Simpan semua", "Save all")} ({results.length})
          </Button>
        </div>
      )}
      {results.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {results.map((r, i) => (
            <Card key={i}>
              <div className="mb-1 flex items-start justify-between gap-2">
                <div className="font-medium">{r.title}</div>
                <Button size="sm" variant="outline" className="text-[13px]" onClick={() => save(r)}>
                  <BookmarkPlus className="h-3.5 w-3.5" /> {t("Simpan ide", "Save idea")}
                </Button>
              </div>
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                {r.body}
              </p>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardTitle>
          {t("Ide tersimpan", "Saved ideas")} <Badge className="text-[13px]">{ideas.length}</Badge>
        </CardTitle>
        {ideas.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={allChecked}
                onChange={() =>
                  setSel(
                    allChecked ? new Set() : new Set(ideas.map((i) => i.id)),
                  )
                }
                aria-label={t("Pilih semua ide", "Select all ideas")}
              />
              {t("Pilih semua", "Select all")} ({sel.size})
            </label>
            <div className="flex flex-wrap items-center gap-3 rounded-md border border-border px-3 py-1.5">
              {(
                [
                  ["threads", "Threads"],
                  ["facebook", "Facebook Page"],
                  ["fbgroup", "Facebook Groups"],
                ] as [Platform, string][]
              ).map(([p, label]) => (
                <label key={p} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={qPlatforms.has(p)}
                    onChange={() =>
                      setQPlatforms((s) => {
                        const n = new Set(s);
                        if (n.has(p)) n.delete(p);
                        else n.add(p);
                        return n;
                      })
                    }
                    aria-label={`${t("Antrekan ke", "Queue to")} ${label}`}
                  />
                  {label}
                </label>
              ))}
              <label className="flex items-center gap-1.5" title={t("AI mencari postingan Threads yang relevan lalu membalas otomatis sesuai batas komentar harian", "AI finds relevant Threads posts for these ideas and replies automatically, within the daily comment limit")}>
                <input
                  type="checkbox"
                  checked={qComment}
                  onChange={() => setQComment((v) => !v)}
                  aria-label={t("Pakai untuk komentar Threads", "Use for Threads comments")}
                />
                {t("Komentar (Threads)", "Comment (Threads)")}
              </label>
            </div>
            <label className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
              <input type="checkbox" checked={removeAfter} onChange={() => setRemoveAfter((v) => !v)} aria-label={t("Hapus ide setelah masuk antrean", "Remove ideas after queuing")} />
              {t("Hapus dari ide tersimpan setelah masuk antrean", "Remove from saved ideas after queuing")}
            </label>
            <Button
              disabled={!sel.size || queuing !== null}
              onClick={addToQueue}
            >
              {queuing !== null && <Loader2 className="h-4 w-4 animate-spin" />}
              {queuing !== null
                ? `${t("Membuat…", "Generating…")} ${queuing}/${job?.total ?? 0}`
                : `${t("Tambah ke antrean", "Add to queue")} (${sel.size * (qPlatforms.size + Number(qComment))})`}
            </Button>
            <Button
              variant="outline"
              disabled={!sel.size || queuing !== null}
              onClick={deleteSelected}
              aria-label={t("Hapus ide terpilih", "Delete selected ideas")}
            >
              <Trash2 className="h-4 w-4" /> {t("Hapus terpilih", "Delete selected")} ({sel.size})
            </Button>
            {queuing !== null && (
              <Button variant="outline" onClick={() => sendToSw({ type: "stopIdeaJob" })}>
                {t("Hentikan", "Stop")}
              </Button>
            )}
            {queuing !== null && job && <JobTimer job={job} t={t} />}
          </div>
        )}
        {job && !job.running && job.finishedAt && Date.now() - job.finishedAt < 30 * 60_000 && (
          <p className={`mb-2 text-[13px] ${job.failed.length && !job.queued ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
            {t("Terakhir: dijadwalkan", "Last run: scheduled")} {job.queued}/{job.total} {t("postingan", "posts")}{job.removed ? ` · ${job.removed} ${t("ide dihapus", "ideas removed")}` : ""}
            {job.failed.length ? ` · ${job.failed.length} ${t("gagal", "failed")} (${job.failed[0]})` : ""}
          </p>
        )}
        {ideas.length === 0 ? (
          <Empty>
            {t("Belum ada ide tersimpan. Autopilot juga mengambil topik dari sini.", "No saved ideas yet. Autopilot also draws topics from here.")}
          </Empty>
        ) : (
          <ul className="divide-y divide-border">
            {ideas.map((i) => (
              <li
                key={i.id}
                className="flex items-start justify-between gap-2 py-2 text-sm"
              >
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={sel.has(i.id)}
                  onChange={() => toggle(i.id)}
                  aria-label={`${t("Pilih", "Select")} ${i.title}`}
                />
                <div className="min-w-0 flex-1 break-words">
                  <div className="font-medium">
                    {i.title} <Badge className="text-[13px]">{KIND_NAMES[i.kind] ? t(...KIND_NAMES[i.kind]) : i.kind}</Badge>
                  </div>
                  <div className="whitespace-pre-wrap text-muted-foreground">
                    {i.body}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`${t("Hapus", "Delete")} ${i.title}`}
                  onClick={() => db.ideas.delete(i.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

const mmss = (ms: number) => {
  const t = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

/** Elapsed time and a rough estimate from the average time per post so far. */
function JobTimer({ job, t }: { job: IdeaJob; t: T }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const elapsed = now - job.startedAt;
  const eta = job.done > 0 ? (elapsed / job.done) * (job.total - job.done) : undefined;
  return (
    <span className="text-[13px] text-muted-foreground">
      {mmss(elapsed)} {t("berjalan", "elapsed")}
      {eta !== undefined ? ` · ~${mmss(eta)} ${t("lagi", "left")}` : ` · ${t("menghitung…", "estimating…")}`}
    </span>
  );
}
