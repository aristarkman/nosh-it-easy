import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { visibleAnnouncement } from "@/lib/announcement";

export function AnnouncementBar() {
  // Nothing until the setting loads, so a switched-off bar never flashes.
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    void supabase
      .from("site_announcement")
      .select("enabled,message")
      .maybeSingle()
      .then(({ data, error }) => {
        if (!stale) setMessage(visibleAnnouncement(data, !!error));
      });
    return () => {
      stale = true;
    };
  }, []);

  if (!message) return null;
  return (
    <div className="bg-primary text-primary-foreground">
      <div className="mx-auto max-w-6xl px-4 py-2 text-center text-xs font-semibold tracking-wide sm:text-sm">
        {message}
      </div>
    </div>
  );
}
