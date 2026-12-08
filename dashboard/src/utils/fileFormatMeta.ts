export type FileFormatVariant = 'xlsx' | 'docx' | 'pptx' | 'pdf' | 'neutral';
export type FileFormatIconKind = 'spreadsheet' | 'presentation' | 'code' | 'doc';

export interface FileFormatMeta {
  ext: string;
  label: string;
  shortLabel: string;
  variant: FileFormatVariant;
  iconKind: FileFormatIconKind;
  isBinaryOffice: boolean;
}

export function getFileFormatMeta(fileNameOrExt: string): FileFormatMeta {
  const raw = (fileNameOrExt ?? '').trim();
  const dotIdx = raw.lastIndexOf('.');
  const ext = (dotIdx !== -1 ? raw.slice(dotIdx + 1) : raw).toLowerCase();

  switch (ext) {
    case 'xlsx':
      return {
        ext: 'xlsx',
        label: 'Excel · .xlsx',
        shortLabel: 'XLSX',
        variant: 'xlsx',
        iconKind: 'spreadsheet',
        isBinaryOffice: true,
      };
    case 'docx':
      return {
        ext: 'docx',
        label: 'Word · .docx',
        shortLabel: 'DOCX',
        variant: 'docx',
        iconKind: 'doc',
        isBinaryOffice: true,
      };
    case 'pptx':
      return {
        ext: 'pptx',
        label: 'PowerPoint · .pptx',
        shortLabel: 'PPTX',
        variant: 'pptx',
        iconKind: 'presentation',
        isBinaryOffice: true,
      };
    case 'pdf':
      return {
        ext: 'pdf',
        label: 'PDF · .pdf',
        shortLabel: 'PDF',
        variant: 'pdf',
        iconKind: 'doc',
        isBinaryOffice: true,
      };
    case 'csv':
      return {
        ext: 'csv',
        label: 'CSV · .csv',
        shortLabel: 'CSV',
        variant: 'neutral',
        iconKind: 'spreadsheet',
        isBinaryOffice: false,
      };
    case 'md':
      return {
        ext: 'md',
        label: 'Markdown · .md',
        shortLabel: 'MD',
        variant: 'neutral',
        iconKind: 'doc',
        isBinaryOffice: false,
      };
    case 'json':
      return {
        ext: 'json',
        label: 'JSON · .json',
        shortLabel: 'JSON',
        variant: 'neutral',
        iconKind: 'code',
        isBinaryOffice: false,
      };
    case 'html':
      return {
        ext: 'html',
        label: 'HTML · .html',
        shortLabel: 'HTML',
        variant: 'neutral',
        iconKind: 'code',
        isBinaryOffice: false,
      };
    case 'txt':
      return {
        ext: 'txt',
        label: 'Texto · .txt',
        shortLabel: 'TXT',
        variant: 'neutral',
        iconKind: 'doc',
        isBinaryOffice: false,
      };
    default: {
      const upper = (ext || 'FILE').toUpperCase();
      return {
        ext: ext || 'file',
        label: `${upper}${ext ? ` · .${ext}` : ''}`,
        shortLabel: upper,
        variant: 'neutral',
        iconKind: 'doc',
        isBinaryOffice: false,
      };
    }
  }
}
