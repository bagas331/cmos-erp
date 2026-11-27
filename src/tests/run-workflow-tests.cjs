const { spawnSync } = require('node:child_process');
const path = require('node:path');

const suites = [
  'pipeline_sequential_stage_and_modal_verification',
  'strategic_mockup_pipeline_integration_test',
  'weekly_partition_and_archive_verification',
  'productivity_tracker_verification',
];
const bootstrap = `
  const fs = require('node:fs');
  const ts = require('typescript');
  process.env.TURSO_DATABASE_URL = '';
  process.env.TURSO_AUTH_TOKEN = '';
  global.fetch = async () => { throw new Error('Network disabled in workflow tests'); };
  require.extensions['.ts'] = (module, filename) => {
    const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    });
    module._compile(compiled.outputText, filename);
  };
`;
for (const suite of suites) {
  const result = spawnSync(process.execPath, ['-'], {
    cwd: path.resolve(__dirname, '../..'),
    input: `${bootstrap}\nrequire('./src/tests/${suite}.ts');`,
    encoding: 'utf8', timeout: 30000,
  });
  if (result.status !== 0) {
    console.error(result.stdout, result.stderr, result.error || '');
    process.exitCode = 1;
  }
  console.log(`${result.status === 0 ? 'PASS' : 'FAIL'} ${suite}`);
}
