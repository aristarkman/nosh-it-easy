import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ANNOUNCEMENT_MAX_LENGTH, DEFAULT_ANNOUNCEMENT } from "@/lib/announcement";

export const Route = createFileRoute("/admin/announcement")({
  head: () => ({ meta: [{ title: "Announcement bar — Admin" }] }),
  component: AnnouncementAdmin,
});

function AnnouncementAdmin() {
  const [enabled, setEnabled] = useState(true);
  const [message, setMessage] = useState(DEFAULT_ANNOUNCEMENT);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void supabase
      .from("site_announcement")
      .select("enabled,message")
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setLoadError(error.message);
        else if (data) {
          setEnabled(data.enabled);
          setMessage(data.message);
        }
        setLoading(false);
      });
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const { error } = await supabase
      .from("site_announcement")
      .upsert({ id: true, enabled, message: message.trim(), updated_at: new Date().toISOString() });
    setSaving(false);
    if (error) toast.error(error.message);
    else toast.success("Saved. Reload the site to see it.");
  };

  if (loading) return <div className="text-muted-foreground">Loading…</div>;

  return (
    <div className="max-w-xl space-y-5">
      <div>
        <h1 className="font-display text-3xl">Announcement bar</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The red strip at the very top of the website.
        </p>
      </div>

      {loadError && (
        <p className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          This setting isn't set up in the database yet ({loadError}).
        </p>
      )}

      <form onSubmit={save} className="space-y-4 rounded-2xl border border-border bg-card p-5">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Show the announcement bar
        </label>
        <label className="block text-sm">
          <span className="font-semibold">Message</span>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={ANNOUNCEMENT_MAX_LENGTH}
            rows={2}
            disabled={!enabled}
            className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 disabled:opacity-50"
          />
        </label>
        {enabled && message.trim() && (
          <div className="rounded-lg bg-primary px-4 py-2 text-center text-xs font-semibold text-primary-foreground sm:text-sm">
            {message.trim()}
          </div>
        )}
        <button
          type="submit"
          disabled={saving || !!loadError}
          className="rounded-full bg-primary px-6 py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </form>
    </div>
  );
}
