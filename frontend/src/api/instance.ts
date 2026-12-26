import { createClient } from './client';

/** 生产/开发全局 client：默认注入真实 fetch transport（dev 经 Vite proxy，生产同源）。 */
export const apiClient = createClient();
