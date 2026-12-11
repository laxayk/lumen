import {
  documentListSchema,
  uploadResponseSchema,
  type DocumentDto,
  type UploadResponse
} from '@lumen/shared';
import { api } from './api';

const form = (file: File) => {
  const body = new FormData();
  body.append('file', file, file.name);
  return body;
};

export const documentsApi = {
  list: async (): Promise<DocumentDto[]> =>
    documentListSchema.parse(await api<unknown>('/documents')).documents,
  upload: async (file: File, keepBoth = false): Promise<UploadResponse> =>
    uploadResponseSchema.parse(
      await api<unknown>(`/documents${keepBoth ? '?keepBoth=true' : ''}`, {
        method: 'POST',
        body: form(file)
      })
    ),
  replace: async (id: string, file: File): Promise<UploadResponse> =>
    uploadResponseSchema.parse(
      await api<unknown>(`/documents/${encodeURIComponent(id)}/replace`, { method: 'POST', body: form(file) })
    ),
  remove: (id: string) => api<void>(`/documents/${encodeURIComponent(id)}`, { method: 'DELETE' })
};
