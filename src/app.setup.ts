import { type INestApplication, ValidationPipe } from '@nestjs/common';

/** HTTP-level config shared by main.ts and the e2e tests, so tests run the app as deployed. */
export function setupApp(app: INestApplication) {
  app.setGlobalPrefix('api');
  // transform: query strings become the DTO's types (?page=2 -> number) via @Type()
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableCors({ origin: process.env.FRONTEND_URL ?? 'http://localhost:3000' });
  return app;
}
