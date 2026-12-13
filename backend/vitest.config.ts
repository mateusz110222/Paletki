import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vitest/config';

export default defineConfig({
    resolve: {alias: {'~encore': fileURLToPath(new URL('./encore.gen', import.meta.url))}},
});
