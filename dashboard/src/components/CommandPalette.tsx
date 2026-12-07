import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Search,
  LayoutGrid,
  MessageSquare,
  Plus,
  Users,
  Sun,
  Moon,
  KeyRound,
  Blocks,
  CornerDownLeft,
} from 'lucide-react';
import type { BotInfo, TeamConfig } from '../types';
import type { ThemeMode } from '../utils/colorContrast';
import type { MainViewMode } from './LeftNavRail';
import { BotAvatar, TeamBotAvatar } from './BotAvatar';

interface CommandPaletteProps {
  open: boolean;
  bots: BotInfo[];
  teams: TeamConfig[];
  theme: ThemeMode;
  viewMode: MainViewMode;
  apiKeyConfigured: boolean;
  onSelectBot: (slug: string) => void;
  onSelectTeam: (teamId: string) => void;
  onToggleSwarm: () => void;
  onOpenCreateBot: () => void;
  onOpenCreateTeam: () => void;
  onToggleTheme: () => void;
  onOpenApiKey: () => void;
  onOpenConnectors?: () => void;
  onClose: () => void;
}

interface PaletteItem {
  id: string;
  group: 'Acciones rápidas' | 'Kubis' | 'Equipos';
  title: string;
  subtitle?: string;
  keywords: string;
  icon: ReactNode;
  badge?: string;
  onSelect: () => void;
}

function normalize(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function shortBotRole(role: string): string {
  const clean = (role || '')
    .replace(/\*\*/g, '')
    .replace(/^(?:Sos|Soy|Eres)\s+[^,.—–:\-]{1,42}[,.—–:\-]\s*/i, '')
    .replace(
      /^(?:especialista|asistente|experto|experta|bot)\s+(?:personal\s+)?(?:dedicado|dedicada|enfocado|enfocada|especializado|especializada|en)\s*(?:a|en)?\s*[:;\-—–]?\s*/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
  const first = clean.split(/(?<=[.!?])\s+/)[0]?.replace(/[.;:]+$/, '').trim() ?? '';
  const text = first || clean || 'Especialista';
  return text.length > 64 ? `${text.slice(0, 62)}…` : text;
}

export function CommandPalette({
  open,
  bots,
  teams,
  theme,
  viewMode,
  apiKeyConfigured,
  onSelectBot,
  onSelectTeam,
  onToggleSwarm,
  onOpenCreateBot,
  onOpenCreateTeam,
  onToggleTheme,
  onOpenApiKey,
  onOpenConnectors,
  onClose,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = [
      {
        id: 'action-vault',
        group: 'Acciones rápidas',
        title: viewMode === 'swarm' ? 'Volver al chat' : 'Abrir Tu baúl de Kubis',
        subtitle:
          viewMode === 'swarm'
            ? 'Regresar a la conversación activa'
            : 'Vista 3D de todos tus Kubis en el escenario',
        keywords: 'baul kubis kubi swarm 3d escenario galeria vista',
        icon: viewMode === 'swarm' ? <MessageSquare size={15} /> : <LayoutGrid size={15} />,
        onSelect: () => {
          onToggleSwarm();
          onClose();
        },
      },
      {
        id: 'action-create-bot',
        group: 'Acciones rápidas',
        title: 'Crear nuevo Kubi',
        subtitle: 'Diseñar un especialista nuevo con identidad 3D única',
        keywords: 'crear nuevo bot kubi especialista agregar +',
        icon: <Plus size={15} />,
        onSelect: () => {
          onOpenCreateBot();
          onClose();
        },
      },
      {
        id: 'action-create-team',
        group: 'Acciones rápidas',
        title: 'Crear nuevo Equipo',
        subtitle: 'Combinar 2 o más Kubis para colaborar juntos',
        keywords: 'crear nuevo equipo team grupo colaborar kubis',
        icon: <Users size={15} />,
        onSelect: () => {
          onOpenCreateTeam();
          onClose();
        },
      },
      {
        id: 'action-theme',
        group: 'Acciones rápidas',
        title: theme === 'dark' ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro',
        subtitle:
          theme === 'dark'
            ? 'Alternar a tema Blanco Estudio'
            : 'Alternar a tema Obsidiana',
        keywords: 'tema theme modo claro oscuro dark light apariencia color',
        icon: theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />,
        badge: theme === 'dark' ? 'Oscuro' : 'Claro',
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'action-apikey',
        group: 'Acciones rápidas',
        title: 'Ajustes: Configurar API Key y Modelo Gemini',
        subtitle: apiKeyConfigured
          ? 'Gestionar GEMINI_API_KEY y modelo activo'
          : 'Ingresar tu GEMINI_API_KEY para activar respuestas',
        keywords: 'api key gemini clave modelo configurar token ajustes',
        icon: <KeyRound size={15} />,
        badge: apiKeyConfigured ? 'Activa' : 'Pendiente',
        onSelect: () => {
          onOpenApiKey();
          onClose();
        },
      },
      ...(onOpenConnectors
        ? [
            {
              id: 'action-connectors',
              group: 'Acciones rápidas' as const,
              title: 'Ajustes: Conectores y Cliente MCP',
              subtitle:
                'Canva MCP, Google Calendar/Gmail/Drive, Notion, NotebookLM, Obsidian, Todoist, GitHub',
              keywords:
                'conectores mcp canva google calendar gmail drive notion notebooklm obsidian todoist github apps permisos',
              icon: <Blocks size={15} />,
              onSelect: () => {
                onOpenConnectors();
                onClose();
              },
            },
          ]
        : []),
    ];

    const botItems: PaletteItem[] = bots.map((b) => ({
      id: `bot-${b.slug}`,
      group: 'Kubis',
      title: b.name,
      subtitle: shortBotRole(b.role),
      keywords: `${b.name} ${b.slug} ${b.role} bot kubi especialista`,
      icon: <BotAvatar bot={b} size={24} />,
      onSelect: () => {
        onSelectBot(b.slug);
        onClose();
      },
    }));

    const teamItems: PaletteItem[] = teams.map((t) => {
      const members = t.memberSlugs
        .map((slug) => bots.find((b) => b.slug === slug))
        .filter((b): b is BotInfo => Boolean(b));
      const memberNames = members.map((m) => m.name).join(', ');
      return {
        id: `team-${t.id}`,
        group: 'Equipos',
        title: t.name,
        subtitle: memberNames || `${t.memberSlugs.length} integrantes`,
        keywords: `${t.name} ${t.id} ${memberNames} ${t.routingRule ?? ''} equipo team`,
        icon: <TeamBotAvatar members={members} size={24} />,
        badge: `${t.memberSlugs.length} Kubis`,
        onSelect: () => {
          onSelectTeam(t.id);
          onClose();
        },
      };
    });

    return [...actions, ...botItems, ...teamItems];
  }, [
    bots,
    teams,
    theme,
    viewMode,
    apiKeyConfigured,
    onSelectBot,
    onSelectTeam,
    onToggleSwarm,
    onOpenCreateBot,
    onOpenCreateTeam,
    onToggleTheme,
    onOpenApiKey,
    onOpenConnectors,
    onClose,
  ]);

  const filteredItems = useMemo(() => {
    const q = normalize(query);
    if (!q) return allItems;
    const tokens = q.split(/\s+/).filter(Boolean);
    return allItems.filter((item) => {
      const hay = normalize(`${item.title} ${item.subtitle ?? ''} ${item.keywords}`);
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, filteredItems.length]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-cmd-index="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const groups: Array<{ label: PaletteItem['group']; items: Array<{ item: PaletteItem; index: number }> }> =
    [];
  const groupOrder: Array<PaletteItem['group']> = ['Acciones rápidas', 'Kubis', 'Equipos'];
  let runningIdx = 0;
  for (const g of groupOrder) {
    const matching = filteredItems.filter((i) => i.group === g);
    if (matching.length > 0) {
      groups.push({
        label: g,
        items: matching.map((item) => ({ item, index: runningIdx++ })),
      });
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredItems.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredItems[activeIndex];
      if (target) target.onSelect();
    }
  };

  return (
    <div
      className="kubo-cmd-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Paleta de comandos rápidos"
    >
      <div
        className="kubo-cmd-panel"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="kubo-cmd-input-row">
          <Search size={16} className="kubo-cmd-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="kubo-cmd-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar Kubi, equipo o acción rápida..."
            aria-label="Buscar comando"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="kubo-cmd-esc">Esc</kbd>
        </div>

        <div className="kubo-cmd-list" ref={listRef} role="listbox">
          {groups.length === 0 ? (
            <div className="kubo-cmd-empty">
              No encontramos resultados para “{query}”.
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.label} className="kubo-cmd-group">
                <div className="kubo-cmd-group-label">{group.label}</div>
                {group.items.map(({ item, index }) => {
                  const isActive = index === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-cmd-index={index}
                      className={`kubo-cmd-item ${isActive ? 'is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => item.onSelect()}
                    >
                      <span className="kubo-cmd-item-icon">{item.icon}</span>
                      <span className="kubo-cmd-item-texts">
                        <strong>{item.title}</strong>
                        {item.subtitle && <span>{item.subtitle}</span>}
                      </span>
                      {item.badge && <span className="kubo-cmd-item-badge">{item.badge}</span>}
                      {isActive && (
                        <span className="kubo-cmd-enter-hint" aria-hidden="true">
                          <CornerDownLeft size={12} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <footer className="kubo-cmd-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> navegar
          </span>
          <span>
            <kbd>Enter</kbd> ejecutar
          </span>
          <span>
            <kbd>Esc</kbd> cerrar
          </span>
        </footer>
      </div>
    </div>
  );
}
