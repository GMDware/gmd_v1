import React from 'react';
import Link from 'next/link';
import DataStore from '@/lib/db/data-store';
import { Badge } from '@/components/ui/Badge';
import { ExternalLink } from 'lucide-react';
import { formatDate } from '@/lib/utils';

type AdminInsight = {
  slug: string;
  title: string;
  summary: string;
  publishedAt?: Date | string | null;
  readTimeMin: number;
};

export default async function AdminInsightsPage() {
  const insights = (await DataStore.getInsights()) as AdminInsight[];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white tracking-tight">Technical Insights & Articles</h1>
        <p className="text-xs text-slate-400">
          Published articles currently shown on the public website. Article editing is not available in this dashboard yet.
        </p>
      </div>

      {insights.length === 0 ? (
        <div className="glass-panel rounded-xl p-6 border border-white/10 text-sm text-slate-400">
          No published insights yet.
        </div>
      ) : (
        <div className="space-y-4">
          {insights.map((item) => (
            <div key={item.slug} className="glass-panel rounded-xl p-6 border border-white/10 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/5 pb-3">
                <div>
                  <h3 className="text-base font-bold text-white">{item.title}</h3>
                  <div className="text-xs font-mono text-slate-400 mt-0.5">
                    Published: {formatDate(item.publishedAt || new Date())} · {item.readTimeMin} min read
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="emerald" size="sm">PUBLISHED</Badge>
                  <Link
                    href={`/insights/${item.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-slate-200 transition-colors"
                  >
                    View article
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">{item.summary}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
