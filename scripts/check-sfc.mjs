import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const sourceDir = join(projectRoot, 'src');

/**
 * Lists every Vue single-file component under a directory.
 *
 * @param {string} directory absolute directory to scan
 * @returns {string[]} absolute file paths sorted for stable output
 */
function findVueComponents(directory) {
  let entries;

  try {
    entries = readdirSync(directory, { recursive: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }

    throw error;
  }

  return entries
    .map((entry) => join(directory, entry))
    .filter((file) => file.endsWith('.vue') && statSync(file).isFile())
    .sort();
}

/**
 * Normalizes a compiler diagnostic into a single readable line.
 *
 * @param {unknown} error compiler error or message
 * @returns {string} normalized message
 */
function describeError(error) {
  if (typeof error === 'string') {
    return error.replace(/\s+/g, ' ').trim();
  }

  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message).replace(/\s+/g, ' ').trim();
  }

  return String(error);
}

/**
 * Parses and compiles one component, collecting every diagnostic.
 *
 * @param {string} file absolute component path
 * @returns {string[]} error messages, empty when the component compiles
 */
function checkComponent(file) {
  const source = readFileSync(file, 'utf8');
  const messages = [];
  let parsed;

  try {
    parsed = parse(source, { filename: file });
  } catch (error) {
    return [describeError(error)];
  }

  for (const error of parsed.errors) {
    messages.push(describeError(error));
  }

  if (messages.length > 0) {
    return messages;
  }

  const { descriptor } = parsed;
  let bindingMetadata;

  if (descriptor.script || descriptor.scriptSetup) {
    try {
      const script = compileScript(descriptor, { id: file });
      bindingMetadata = script.bindings;
    } catch (error) {
      messages.push(describeError(error));
    }
  }

  if (descriptor.template) {
    try {
      const template = compileTemplate({
        source: descriptor.template.content,
        filename: file,
        id: file,
        scoped: descriptor.styles.some((style) => style.scoped),
        compilerOptions: { bindingMetadata },
      });

      for (const error of template.errors) {
        messages.push(describeError(error));
      }
    } catch (error) {
      messages.push(describeError(error));
    }
  }

  return messages;
}

const components = findVueComponents(sourceDir);
const failures = [];

for (const component of components) {
  for (const message of checkComponent(component)) {
    failures.push(`${relative(projectRoot, component)}: ${message}`);
  }
}

for (const failure of failures) {
  console.error(`SFC error: ${failure}`);
}

if (failures.length > 0) {
  console.error(
    `SFC check failed: ${failures.length} error(s), ${components.length} component(s).`,
  );
  process.exitCode = 1;
} else {
  console.log(`SFC check passed: ${components.length} component(s).`);
}
