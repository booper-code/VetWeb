# VetCloudPro

VetCloudPro is a multi-clinic veterinary practice-management web application.
The locally verified v1 pilot candidate has a **CONDITIONAL GO for development
freeze**. Formal source acceptance is pending and production cutover is blocked.

- **Start here:** [`AGENTS.md`](AGENTS.md)
- **Maintainer onboarding:** [maintenance handbook](docs/maintenance/README.md)
- **Architecture:** [`docs/maintenance/architecture.md`](docs/maintenance/architecture.md)
- **Invariants:** [`docs/maintenance/invariants.md`](docs/maintenance/invariants.md)
- **Development and tests:** [`docs/maintenance/development.md`](docs/maintenance/development.md)
- **Production and recovery:** [`docs/maintenance/production.md`](docs/maintenance/production.md)
- **Status and next steps:** [`docs/maintenance/status.md`](docs/maintenance/status.md)
- **v1 candidate and acceptance evidence:** [`docs/maintenance/acceptance.md`](docs/maintenance/acceptance.md)

The section below is the original `create-next-app` boilerplate, retained for
history. It is not the deployment model for this project: VetCloudPro ships as a
static export with Firebase, Cloudflare Workers, and a separate Cloud Run service.
See the maintenance handbook before using any command below.

## Legacy create-next-app notes

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
# VetWeb
