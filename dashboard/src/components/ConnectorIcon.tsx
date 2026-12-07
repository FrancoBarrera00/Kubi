import type { ReactNode } from 'react';
import {
  BookOpen,
  Calendar,
  CheckSquare,
  FileText,
  Gem,
  GitBranch,
  Palette,
  Plug,
  Play,
} from 'lucide-react';

interface ConnectorVisual {
  shortName: string;
  bg: string;
  color: string;
  renderIcon: (size: number) => ReactNode;
}

const VISUALS: Record<string, ConnectorVisual> = {
  canva: {
    shortName: 'Canva',
    bg: 'rgba(139, 92, 246, 0.16)',
    color: '#8B5CF6',
    renderIcon: (s) => <Palette size={s} />,
  },
  'google-workspace': {
    shortName: 'Google Workspace',
    bg: 'rgba(59, 130, 246, 0.15)',
    color: '#3B82F6',
    renderIcon: (s) => <Calendar size={s} />,
  },
  notion: {
    shortName: 'Notion',
    bg: 'rgba(148, 163, 184, 0.18)',
    color: '#64748B',
    renderIcon: (s) => <FileText size={s} />,
  },
  notebooklm: {
    shortName: 'NotebookLM',
    bg: 'rgba(16, 185, 129, 0.16)',
    color: '#10B981',
    renderIcon: (s) => <BookOpen size={s} />,
  },
  youtube: {
    shortName: 'YouTube',
    bg: 'rgba(239, 68, 68, 0.16)',
    color: '#EF4444',
    renderIcon: (s) => <Play size={s} />,
  },
  obsidian: {
    shortName: 'Obsidian',
    bg: 'rgba(168, 85, 247, 0.16)',
    color: '#A855F7',
    renderIcon: (s) => <Gem size={s} />,
  },
  todoist: {
    shortName: 'Todoist',
    bg: 'rgba(244, 63, 94, 0.16)',
    color: '#F43F5E',
    renderIcon: (s) => <CheckSquare size={s} />,
  },
  github: {
    shortName: 'GitHub',
    bg: 'rgba(100, 116, 139, 0.18)',
    color: '#475569',
    renderIcon: (s) => <GitBranch size={s} />,
  },
};

export function getConnectorShortName(id: string, fallbackName: string): string {
  return VISUALS[id]?.shortName ?? fallbackName;
}

export function ConnectorIcon({
  id,
  size = 15,
  compact = false,
}: {
  id: string;
  size?: number;
  compact?: boolean;
}) {
  const vis = VISUALS[id] ?? {
    shortName: id,
    bg: 'rgba(6, 182, 212, 0.15)',
    color: '#06B6D4',
    renderIcon: (s: number) => <Plug size={s} />,
  };

  return (
    <span
      className={`kubo-app-icon-badge ${compact ? 'is-compact' : ''}`}
      style={{ background: vis.bg, color: vis.color }}
      aria-hidden="true"
    >
      {vis.renderIcon(size)}
    </span>
  );
}
