#!/usr/bin/env node
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(SCRIPT_DIR, '..');
const MANIFEST_PATH = join(SCRIPT_DIR, 'icon-manifest.json');

const ICONS_DIR = process.env.GOLD_ICONS_DIR || '/tmp/opencode/gold-icons';
const LUCIDE_REPO = process.env.GOLD_LUCIDE_REPO || join(ICONS_DIR, 'lucide');
const UNIFIED_ICONS_REPO =
  process.env.GOLD_UNIFIED_ICONS_REPO || join(ICONS_DIR, 'unified-icons');

const ICONS_ROOT = join(REPO_ROOT, 'src/assets/icons');
const COLLECTION_DEST = Object.freeze({
  lucide: join(ICONS_ROOT, 'lucide'),
  'font-awesome/solid': join(ICONS_ROOT, 'font-awesome/solid'),
  'font-awesome/regular': join(ICONS_ROOT, 'font-awesome/regular'),
});
const LICENSE_DEST = join(ICONS_ROOT, 'licenses');

const CHECK_MODE = process.argv.includes('--check');

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));

/**
 * @param {string} collection manifest source set, `lucide` or `font-awesome`
 * @returns {string} clone directory holding that source set
 */
function sourceRoot(collection) {
  const source = manifest.sources[collection];
  if (!source || typeof source.path !== 'string') {
    throw new Error(`Manifest source set "${collection}" is not declared`);
  }
  return join(UNIFIED_ICONS_REPO, source.path);
}

/**
 * Builds one copy job per manifest entry.
 *
 * @returns {{ collection: string, name: string, source: string, canonical?: string, dest: string }[]}
 */
function buildJobs() {
  const lucideSource = sourceRoot('lucide');
  const fontAwesomeSource = sourceRoot('font-awesome');
  const jobs = [];

  for (const name of manifest.lucide) {
    jobs.push({
      collection: 'lucide',
      name,
      source: join(lucideSource, `${name}.svg`),
      canonical: join(LUCIDE_REPO, 'icons', `${name}.svg`),
      dest: join(COLLECTION_DEST['lucide'], `${name}.svg`),
    });
  }

  for (const style of ['solid', 'regular']) {
    for (const name of manifest.fontAwesome[style]) {
      jobs.push({
        collection: `font-awesome/${style}`,
        name,
        source: join(fontAwesomeSource, style, `${name}.svg`),
        dest: join(COLLECTION_DEST[`font-awesome/${style}`], `${name}.svg`),
      });
    }
  }

  return jobs;
}

/**
 * @returns {{ name: string, source: string, dest: string }[]}
 */
function buildLicenseJobs() {
  return manifest.licenses.map((license) => ({
    name: license.name,
    source: join(UNIFIED_ICONS_REPO, license.source),
    dest: join(LICENSE_DEST, license.name),
  }));
}

/**
 * Fails when the clones do not hold an upstream file for every manifest entry.
 *
 * @param {object[]} jobs icon copy jobs
 * @param {object[]} licenseJobs license copy jobs
 * @returns {void}
 */
function verifySources(jobs, licenseJobs) {
  const missing = [];

  for (const job of jobs) {
    if (!existsSync(job.source)) {
      missing.push(`source for ${job.collection}:${job.name} (${job.source})`);
    }
    if (job.canonical && !existsSync(job.canonical)) {
      missing.push(
        `canonical ${job.collection}:${job.name} (${job.canonical})`,
      );
    }
  }

  for (const job of licenseJobs) {
    if (!existsSync(job.source)) {
      missing.push(`license ${job.name} (${job.source})`);
    }
  }

  if (missing.length > 0) {
    for (const entry of missing) {
      console.error(`Missing ${entry}`);
    }
    throw new Error(`${missing.length} icon source(s) not found`);
  }
}

/**
 * @param {string} directory directory to empty and recreate
 * @returns {void}
 */
function clearDirectory(directory) {
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
}

/**
 * @param {string} directory directory to scan recursively
 * @returns {string[]} absolute paths of the SVG files below it
 */
function listSvgFiles(directory) {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory, { recursive: true })
    .map((entry) => join(directory, entry))
    .filter((file) => file.endsWith('.svg') && statSync(file).isFile());
}

/**
 * @param {string} left first file
 * @param {string} right second file
 * @returns {boolean} true when both hold the same bytes
 */
function sameBytes(left, right) {
  return readFileSync(left).equals(readFileSync(right));
}

/**
 * Copies every manifest entry and license from the clones.
 *
 * @param {object[]} jobs icon copy jobs
 * @param {object[]} licenseJobs license copy jobs
 * @returns {void}
 */
function vendorIcons(jobs, licenseJobs) {
  verifySources(jobs, licenseJobs);

  for (const directory of Object.values(COLLECTION_DEST)) {
    clearDirectory(directory);
  }
  clearDirectory(LICENSE_DEST);

  const counts = { lucide: 0, solid: 0, regular: 0 };
  for (const job of jobs) {
    mkdirSync(dirname(job.dest), { recursive: true });
    copyFileSync(job.source, job.dest);
    if (job.collection === 'lucide') {
      counts.lucide += 1;
    } else if (job.collection === 'font-awesome/solid') {
      counts.solid += 1;
    } else {
      counts.regular += 1;
    }
  }

  for (const job of licenseJobs) {
    mkdirSync(dirname(job.dest), { recursive: true });
    copyFileSync(job.source, job.dest);
  }

  console.log('Vendored icons from local clones:');
  console.log(`  lucide:               ${counts.lucide}`);
  console.log(`  font-awesome solid:   ${counts.solid}`);
  console.log(`  font-awesome regular: ${counts.regular}`);
  console.log(`  total icons:          ${jobs.length}`);
  console.log('Copied license files:');
  for (const job of licenseJobs) {
    console.log(`  ${relative(REPO_ROOT, job.dest)}`);
  }
}

/**
 * Compares the vendored files with the clones byte for byte and reports every
 * missing, differing or unexpected file as a mismatch.
 *
 * @param {object[]} jobs icon copy jobs
 * @param {object[]} licenseJobs license copy jobs
 * @returns {void}
 */
function checkIcons(jobs, licenseJobs) {
  const mismatches = [];

  for (const job of jobs) {
    if (!existsSync(job.dest)) {
      mismatches.push(`missing ${relative(REPO_ROOT, job.dest)}`);
      continue;
    }
    if (!sameBytes(job.source, job.dest)) {
      mismatches.push(`differs ${relative(REPO_ROOT, job.dest)}`);
    }
    if (job.canonical && !existsSync(job.canonical)) {
      mismatches.push(
        `missing canonical ${job.collection}:${job.name} (${job.canonical})`,
      );
    }
  }

  for (const job of licenseJobs) {
    if (!existsSync(job.dest)) {
      mismatches.push(`missing ${relative(REPO_ROOT, job.dest)}`);
      continue;
    }
    if (!sameBytes(job.source, job.dest)) {
      mismatches.push(`differs ${relative(REPO_ROOT, job.dest)}`);
    }
  }

  const expected = new Set(jobs.map((job) => job.dest));
  const vendored = Object.values(COLLECTION_DEST).flatMap((directory) =>
    listSvgFiles(directory),
  );
  for (const file of vendored) {
    if (!expected.has(file)) {
      mismatches.push(`unexpected ${relative(REPO_ROOT, file)}`);
    }
  }

  for (const mismatch of mismatches) {
    console.error(mismatch);
  }

  console.log(`checked=${jobs.length} mismatches=${mismatches.length}`);
  if (mismatches.length > 0) {
    process.exitCode = 1;
  }
}

try {
  const jobs = buildJobs();
  const licenseJobs = buildLicenseJobs();

  if (CHECK_MODE) {
    verifySources(jobs, licenseJobs);
    checkIcons(jobs, licenseJobs);
  } else {
    vendorIcons(jobs, licenseJobs);
  }
} catch (error) {
  console.error(`vendor-icons failed: ${error.message}`);
  process.exitCode = 1;
}
