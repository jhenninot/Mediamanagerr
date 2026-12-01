// Icônes Lucide (https://lucide.dev) utilisées dans plusieurs écrans
import { Download, CircleCheck, TriangleAlert, Trash2, PenLine, Minus, Dot } from 'lucide-vue-next';

/** Icône d'un événement d'historique Sonarr/Radarr */
export const historyIcon = (kind) =>
  ({
    grabbed: Download,
    downloadFolderImported: CircleCheck,
    downloadFailed: TriangleAlert,
    episodeFileDeleted: Trash2,
    movieFileDeleted: Trash2,
    episodeFileRenamed: PenLine,
    movieFileRenamed: PenLine,
    downloadIgnored: Minus,
  })[kind] || Dot;
