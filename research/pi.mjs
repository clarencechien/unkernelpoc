import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(
  new URL('./node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js', import.meta.url),
);
const extension = fileURLToPath(new URL('./search.mjs', import.meta.url));
export async function askPi(
  prompt,
  env = process.env,
  { search = true, schema, timeout = 300000 } = {},
) {
  if (!env.RESEARCH_MODEL_KEY) throw Error('Missing RESEARCH_MODEL_KEY');
  const home = await mkdtemp(join(tmpdir(), 'unlinux-pi-'));
  try {
    const dir = join(home, 'agent');
    await mkdir(dir);
    const model = env.RESEARCH_MODEL || 'gpt-4.1-mini';
    await writeFile(
      join(dir, 'models.json'),
      JSON.stringify({
        providers: {
          research: {
            api: 'openai-completions',
            baseUrl: env.RESEARCH_MODEL_URL || 'https://api.openai.com/v1',
            apiKey: '$RESEARCH_MODEL_KEY',
            models: [
              {
                id: model,
                name: model,
                contextWindow: model === 'unlinux-local' ? 8192 : 64000,
                maxTokens: model === 'unlinux-local' ? 720 : 3500,
                compat: { supportsDeveloperRole: false },
                ...(schema && {
                  samplingParams: {
                    temperature: 0.2,
                    response_format: {
                      type: 'json_schema',
                      json_schema: { name: 'experiment_plan', strict: true, schema },
                    },
                  },
                }),
              },
            ],
          },
        },
      }),
    );
    return await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          cli,
          '--print',
          '--no-session',
          '--no-extensions',
          '--no-skills',
          '--no-context-files',
          '--no-prompt-templates',
          ...(search
            ? ['--extension', extension, '--tools', 'source_search,read_github_document']
            : ['--no-tools']),
          '--model',
          'research/' + model,
          '--thinking',
          'off',
        ],
        {
          cwd: home,
          env: {
            PATH: process.env.PATH,
            HOME: home,
            PI_CODING_AGENT_DIR: dir,
            RESEARCH_MODEL_KEY: env.RESEARCH_MODEL_KEY,
            ...(search &&
              env.RESEARCH_READ_TOKEN && { RESEARCH_READ_TOKEN: env.RESEARCH_READ_TOKEN }),
            ...(env.BRAVE_SEARCH_API_KEY && { BRAVE_SEARCH_API_KEY: env.BRAVE_SEARCH_API_KEY }),
          },
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
      let output = '',
        details = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (b) => {
        output += b.toString();
        if (Buffer.byteLength(output) > 95000) child.kill('SIGKILL');
      });
      child.stderr.on('data', (b) => {
        details = (details + b.toString()).slice(-3000);
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        if (code === 0 && output.trim()) resolve(output.trim());
        else {
          const status = (details + ' ' + output).match(/\b(401|403|404|429|5\d\d)\b/);
          reject(
            Error(
              'Pi 未完成研究' +
                (status ? ' · HTTP ' + status[1] : signal ? ' · ' + signal : ' · exit ' + code),
            ),
          );
        }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
