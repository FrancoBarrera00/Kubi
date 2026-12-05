export type BotState = 'idle' | 'thinking' | 'working' | 'waiting_approval' | 'done';

export type BotShape =
  | 'circle'
  | 'squircle'
  | 'triangle'
  | 'cloud'
  | 'drop'
  | 'hexagon';

export type BotAccessory = 'none' | 'glasses' | 'cap' | 'badge';

export type ToyBodyType =
  | 'organicCube'
  | 'owlCapsule'
  | 'androidChubby'
  | 'flameDrop'
  | 'hoodedSphere'
  | 'bentoFolder'
  | 'softCloud'
  | 'cuteGhost'
  | 'roundedDiamond'
  | 'retroRobot';

export type ToyFaceStyle =
  | 'architectSpecs'
  | 'owlAnalytical'
  | 'ledVisor'
  | 'sparkleBlush'
  | 'scannerMonocle'
  | 'curiousBento'
  | 'minimalDots'
  | 'chillRelaxed'
  | 'happyArcs';

export type ToyHeadAccessory =
  | 'techVisorBadge'
  | 'compassAntenna'
  | 'chestCoreHalo'
  | 'studioHeadphones'
  | 'twinAtomRings'
  | 'articulatedTab';

export type ToyFloatingProp =
  | 'holoBarChart'
  | 'holoCoinRing'
  | 'orbitalDataPod'
  | 'sparkStarTrail'
  | 'scannerProbe'
  | 'sortedMicroCubes';

export interface BotStatus {
  state: BotState;
  currentTask: string;
  progress: number;
  color: string;
  shape: BotShape;
  accessory: BotAccessory;
  bodyType?: ToyBodyType;
  faceStyle?: ToyFaceStyle;
  headAccessory?: ToyHeadAccessory;
  floatingProp?: ToyFloatingProp;
  updatedAt: string | null;
}

export interface WorkspaceFile {
  name: string;
  updatedAt: string;
}

export interface BotInfo {
  slug: string;
  name: string;
  role: string;
  /** Rol editable (sin el prefijo "Sos X, especialista dedicado a:") */
  editableRole?: string;
  personality?: string;
  /** Bot base del template público (no se puede eliminar desde la UI) */
  isBase?: boolean;
  skills: string[];
  memoria: string;
  avatarUrl: string | null;
  workspaceFiles: WorkspaceFile[];
  status: BotStatus;
}

export type PipelineEventType = 'message' | 'file_transfer' | 'file_ready';

export interface PipelineEvent {
  id: string;
  type: PipelineEventType;
  from: string;
  to: string;
  text: string;
  fileName?: string;
  filePath?: string;
  summary?: string;
  timestamp: string;
}

export interface ReadyFile {
  botSlug: string;
  botName: string;
  fileName: string;
  relativePath: string;
  extension: string;
  summary?: string;
  updatedAt: string;
}

export interface ChatAttachment {
  botSlug: string;
  fileName: string;
  downloadUrl: string;
  relativePath: string;
  summary?: string;
}

export interface UserUploadMeta {
  fileName: string;
  mimeType: string;
  size: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  botSlug?: string;
  botName?: string;
  modelUsed?: string;
  text: string;
  attachments?: ChatAttachment[];
  uploads?: UserUploadMeta[];
  toolsUsed?: string[];
  timestamp: string;
}

export interface TeamConfig {
  id: string;
  name: string;
  memberSlugs: string[];
  routingRule?: string;
  isDefault?: boolean;
  createdAt: string;
}

export interface BotsApiResponse {
  bots: BotInfo[];
  events: PipelineEvent[];
  readyFiles: ReadyFile[];
  timestamp: string;
}

export const STATE_META: Record<
  BotState,
  { label: string; dot: string; badgeBg: string; badgeText: string }
> = {
  idle: {
    label: 'En reposo',
    dot: '#64748B',
    badgeBg: 'rgba(100, 116, 139, 0.16)',
    badgeText: '#CBD5E1',
  },
  thinking: {
    label: 'Pensando',
    dot: '#38BDF8',
    badgeBg: 'rgba(56, 189, 248, 0.16)',
    badgeText: '#7DD3FC',
  },
  working: {
    label: 'Trabajando',
    dot: '#8B5CF6',
    badgeBg: 'rgba(139, 92, 246, 0.18)',
    badgeText: '#DDD6FE',
  },
  waiting_approval: {
    label: 'Esperando confirmación',
    dot: '#F59E0B',
    badgeBg: 'rgba(245, 158, 11, 0.2)',
    badgeText: '#FCD34D',
  },
  done: {
    label: 'Listo',
    dot: '#10B981',
    badgeBg: 'rgba(16, 185, 129, 0.18)',
    badgeText: '#6EE7B7',
  },
};
