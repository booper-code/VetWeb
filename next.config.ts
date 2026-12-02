import type { NextConfig } from "next";

const productionStatic = process.env.VETCLOUD_PRODUCTION_STATIC === '1';
if (productionStatic && process.env.NEXT_PUBLIC_FIREBASE_STAGING_CONFIG !== undefined) {
  throw new Error('Unset NEXT_PUBLIC_FIREBASE_STAGING_CONFIG for a production build.');
}

const nextConfig: NextConfig = {
  // Keep the development indicator away from the sidebar footer.
  devIndicators: {
    position: 'bottom-right',
  },
  // The Cloudflare profiles are static; ordinary builds retain Next's default output.
  ...(process.env.VETCLOUD_STATIC_EXPORT === '1' ? { output: 'export' as const } : {}),
  ...(productionStatic ? { distDir: 'out-production' } : {}),
};

export default nextConfig;
