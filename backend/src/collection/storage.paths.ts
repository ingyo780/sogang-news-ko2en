import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConfigService } from '@nestjs/config';

export function storagePaths(config: ConfigService) {
  const backendRoot = fileURLToPath(new URL('../../', import.meta.url));
  const root = resolve(backendRoot, config.getOrThrow<string>('STORAGE_ROOT'));
  return {
    root,
    images: join(root, 'images'),
    sources: join(root, 'sources'),
    staging: join(root, '.staging'),
  };
}
