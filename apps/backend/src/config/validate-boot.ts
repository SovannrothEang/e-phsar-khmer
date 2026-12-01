import { validate } from './config.validation';

// Deploy-pipeline entry point: runs the same schema the app validates on boot
// against the production environment, before `db:migrate` touches the
// database. A value that would crashloop the new deploy therefore stops the
// pipeline while the old deploy is still the one running.
try {
  validate(process.env);
} catch (error) {
  console.error(
    `Refusing to deploy: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

console.log('[config] production environment passed the boot schema');
