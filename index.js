/*
 * Copyright 2024 Comcast Cable Communications Management, LLC
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * This script runs benchmarks for multiple frameworks.
 * It retrieves the framework versions, runs the benchmarks,
 * collects the results, and writes them to a file.
 */

import fs from "fs";
import shell from 'shelljs';
import { runBenchmark, getBrowserVersion } from "./testrunner/runBenchmark.js";
import { runStartupBenchmark } from "./testrunner/runStartup.js";
import { processResults, processStartupResults } from "./testrunner/processResults.js";
import { compareBenchmarks, formatComparisonMarkdown } from "./testrunner/compareResults.js";
import { writeResults } from "./testrunner/writeResults.js";
import { getJavaScriptBundleSize } from "./testrunner/totalBundlefileSize.js";


/**
 * Check for --results or -r argument
 */
const args = process.argv.slice(2);
let writeOfficialResultsFlag = false;

if (args.includes('--results') || args.includes('-r')) {
    writeOfficialResultsFlag = true;
}

/**
 * Check for --startup-only argument: run only the cold-startup benchmark
 * (plus bundle sizes) and skip the throughput and memory benchmarks.
 * Useful for validating the startup functionality quickly.
 */
const startupOnlyFlag = args.includes('--startup-only');

/**
 * Parses a `--name value` or `--name=value` CLI argument.
 * @param {string} name - Argument name without leading dashes.
 * @returns {string|undefined} The argument value, if present.
 */
const getArgValue = (name) => {
    const flag = `--${name}`;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === flag && i + 1 < args.length && !args[i + 1].startsWith('--')) {
            return args[i + 1];
        }
        if (args[i].startsWith(`${flag}=`)) {
            return args[i].slice(flag.length + 1);
        }
    }
    return undefined;
};

/**
 * Compare mode: `node index.js --compare --base <dir> --current <dir>
 * [--threshold <pct>] [--strict] [--startup-only]`.
 * Compares two already-built `dist/<dir>` bundles on the same machine/browser.
 */
const compareFlag = args.includes('--compare');
const compareBase = getArgValue('base');
const compareCurrent = getArgValue('current');
const compareThresholdRaw = getArgValue('threshold');
const compareThreshold = compareThresholdRaw === undefined ? 10 : parseFloat(compareThresholdRaw);
const compareStrict = args.includes('--strict');

// Fail fast before launching a browser when compare args are invalid.
if (compareFlag) {
    if (!compareBase || !compareCurrent) {
        console.error('Compare mode requires --base <dist-dir> and --current <dist-dir>, e.g. node index.js --compare --base renderer-base --current renderer-pr [--threshold 10] [--strict] [--startup-only]');
        process.exit(1);
    }
    if (!Number.isFinite(compareThreshold) || compareThreshold < 0) {
        console.error(`Invalid --threshold '${compareThresholdRaw}', expected a non-negative number (percent)`);
        process.exit(1);
    }
}

/**
 * Checks if the './dist' directory exists.
 * If it doesn't exist, it logs an error message and exits the process.
 */
if (!fs.existsSync('./dist')) {
    console.error('Please run `npm run setup` first');
    process.exit(1);
}

/**
 * Looks up the version of a framework by reading its package.json and package-lock.json files.
 * @param {string} dir - The directory of the framework.
 * @returns {string} The version of the framework.
 */
const lookupFrameworkVersion = (dir) => {
    if (!fs.existsSync(`./frameworks/${dir}/package.json`)) {
        return '';
    }

    const packageJson = JSON.parse(fs.readFileSync(`./frameworks/${dir}/package.json`, 'utf8'));
    const dependencies = Object.keys(packageJson.dependencies);
    if (dependencies.length === 0) {
        return '';
    }

    // grab the first dependency
    const dependency = dependencies[0] || '';

    // check if the package-lock.json exists
    if (!fs.existsSync(`./frameworks/${dir}/package-lock.json`)) {
        return '';
    }

    // read the package-lock.json and find /node_modules/dependency/version
    const packageLock = JSON.parse(fs.readFileSync(`./frameworks/${dir}/package-lock.json`, 'utf8'));
    const dependencyString = `node_modules/${dependency}`;

    // find the dependency in the package-lock.json
    if (!packageLock.packages[dependencyString]) {
        return '';
    }

    const packageInfo = packageLock.packages[dependencyString];

    // check if it's a linked dependency (local file)
    if (packageInfo.link && packageInfo.resolved) {
        // for linked packages, read the version from the linked package.json
        const linkedPath = `./frameworks/${dir}/${packageInfo.resolved}/package.json`;
        if (fs.existsSync(linkedPath)) {
            const linkedPackageJson = JSON.parse(fs.readFileSync(linkedPath, 'utf8'));
            return linkedPackageJson.version || '';
        }
        return '';
    }

    // grab the version for npm packages
    return packageInfo.version || '';
}

/**
 * Retrieves the list of subdirectories in the './dist' folder.
 * @returns {string[]} An array of subdirectory names.
 */
const dirs = fs.readdirSync('./dist', { withFileTypes: true })
    .filter(dirent => dirent.isDirectory())
    .map(dirent => dirent.name);

/**
 * Checks if there are any frameworks to benchmark.
 * If there are no frameworks, it logs an error message and exits the process.
 */
if (dirs.length === 0) {
    console.error('No frameworks to benchmark, please ensure you have at least one framework in the dist folder');
    process.exit(1);
}

const frameworkVersions = {};
dirs.forEach( (f) => {
    const version = lookupFrameworkVersion(f);
    frameworkVersions[f] = version;
});

/**
 * Runs the benchmark for each framework.
 * Collects the benchmark results, memory results, and file size results.
 */

/**
 * The benchmark results object.
 * @typedef {import('./testrunner/types/results.js').Results} Results
 * @typedef {import('./testrunner/types/memoryResults.js').MemoryResults} MemoryResults
 * @typedef {import('./testrunner/types/fileSizeResults.js').FileSizeResults} FileSizeResults
 * @typedef {import('./testrunner/types/startupResults.js').StartupResults} StartupResults
 * 
 * @typedef {?Results} results
 */
let results = null;

/**
 * The memory results object.
 * @typedef {?MemoryResults} memoryResults
 */
let memoryResults = null;

/**
 * The file size results object.
 * @typedef {?FileSizeResults} fileSizeResults
*/
let fileSizeResults = null;

/**
 * The startup results object.
 * @typedef {?StartupResults} startupResults
*/
let startupResults = null;
let idx = 0;

/**
 * Retrieves the browser version and logs it.
 */
const browserVersion = await getBrowserVersion();
console.log('Browser version:', browserVersion);

/**
 * Initializes the results object.
 * @typedef {import('./testrunner/types/results.js').Result} Result
 * @returns {Result} The results object.
 */
const createNewResult = () => {
    return {
        create: null,
        update: null,
        skipNth: null,
        select: null,
        swap: null,
        remove: null,
        createLots: null,
        append: null,
        clear: null
    }
}

/**
 * Runs the benchmark for a specific framework.
 * @param {string} dir - The directory of the framework.
 */
const run = async (dir) => {
    if (results === null) results = {};
    if (memoryResults === null) memoryResults = {};
    if (fileSizeResults === null) fileSizeResults = {};
    if (startupResults === null) startupResults = {};

    results[dir] = createNewResult();

    if (!startupOnlyFlag) {
        console.log(`Running benchmark for ${dir}`);
        const result = await runBenchmark(`http://localhost:8080/${dir}/`);
        results[dir] = result;

        // run memory benchmark
        console.log(`Running memory benchmark for ${dir}`);
        const memoryResult = await runBenchmark(`http://localhost:8080/${dir}/#memory`);
        memoryResults[dir] = memoryResult;
    } else {
        console.log(`Skipping throughput and memory benchmarks for ${dir} (--startup-only)`);
    }

    // run startup benchmark (cold load to first frame, fresh context per run)
    console.log(`Running startup benchmark for ${dir}`);
    const startupResult = await runStartupBenchmark(`http://localhost:8080/${dir}/`);
    startupResults[dir] = startupResult;

    // get the total size of the javascript bundle
    console.log(`Getting total size of the javascript bundle for ${dir}`);
    const fileSize = getJavaScriptBundleSize(`./dist/${dir}`);
    fileSizeResults[dir] = fileSize;

    idx++;
    if (idx < dirs.length) {
        run(dirs[idx]);
    } else {
        console.log('All benchmarks done!');

        console.log('Benchmark results:');
        console.log(results);

        console.log('Memory results:');
        console.log(memoryResults);

        console.log('Startup results:');
        console.log(startupResults);

        console.log('File size results:');
        console.log(fileSizeResults);

        if (startupOnlyFlag) {
            const processedStartup = processStartupResults(startupResults, fileSizeResults);
            console.log('Processed startup results:');
            console.log(processedStartup);
            console.table(Object.fromEntries(
                Object.entries(processedStartup).map(([fw, r]) => [fw, {
                    startup: r.startup?.time ?? 'Failed',
                    mean: r.startup?.mean ?? '-',
                    min: r.startup && r.startup.min >= 0 ? `${r.startup.min.toFixed(2)}ms` : '-',
                    runs: r.startup?.runs?.length ?? 0,
                    bundleKB: r.fileSize ?? 'n/a',
                }])
            ));

            console.log('Writing results...');
            const filename = await writeResults(processedStartup, frameworkVersions, browserVersion);

            if (writeOfficialResultsFlag) {
                writeOfficialResults(filename);
            }
            return;
        }

        const processedResults = processResults(results, memoryResults, fileSizeResults, startupResults);
        console.log('Processed results:');
        console.log(processedResults);

        console.log('Writing results...');
        const filename = await writeResults(processedResults, frameworkVersions, browserVersion);

        if (writeOfficialResultsFlag) {
            writeOfficialResults(filename);
        }
    }
}

/**
 * Writes the results to a file.
 * @param {string} filename - The processed benchmark results.
 *
 * @returns {void}
 */
const writeOfficialResults = (filename) => {
    console.log('Writing official results...');
    const sourceFile = `./results/${filename}`;

    // Ensure the official_results directory exists
    if (!fs.existsSync('./official_results')) {
        fs.mkdirSync('./official_results');
    }

    // Generate a filename with the current date in YYYYMMDD format
    const currentDate = new Date();
    const formattedDate = currentDate.toISOString().slice(0, 10).replace(/-/g, '');
    const cleanedFilename = filename.replace('_results_', '_');
    let newFilename = `${formattedDate}_${cleanedFilename}`;

    // Don't overwrite an earlier run of the same day, add a counter suffix instead
    if (fs.existsSync(`./official_results/${newFilename}`)) {
        const extIndex = newFilename.lastIndexOf('.');
        const base = newFilename.slice(0, extIndex);
        const ext = newFilename.slice(extIndex);

        let counter = 2;
        while (fs.existsSync(`./official_results/${base}_${counter}${ext}`)) {
            counter++;
        }

        newFilename = `${base}_${counter}${ext}`;
    }

    // Copy the file to the new location with the new filename
    shell.cp(sourceFile, `./official_results/${newFilename}`);
    console.log(`Official results written to: ./official_results/${newFilename}`);

    // Update the filename variable for use in the results.json file
    filename = newFilename;

    // Load or create the results.json file
    let resultsJson = {};
    const resultsJsonPath = './official_results/results.json';
    
    if (fs.existsSync(resultsJsonPath)) {
        const fileContent = fs.readFileSync(resultsJsonPath, 'utf8');
        resultsJson = JSON.parse(fileContent);
    }

    // Add the new result to the JSON object
    const blitsVersion = 'Blits ' + frameworkVersions['blits'] || '';
    const rendererVersion = 'Renderer ' + frameworkVersions['renderer'] || '';
    const ftlVersion = frameworkVersions['ftl'] ? `FTL ${frameworkVersions['ftl']} ` : '';
    const version = `${formattedDate} ${blitsVersion} ${rendererVersion} ${ftlVersion}${browserVersion}`;

    // Make sure a repeated run on the same day with identical versions gets its own entry
    let versionKey = version;
    let versionCounter = 2;
    while (resultsJson[versionKey] !== undefined) {
        versionKey = `${version} (${versionCounter})`;
        versionCounter++;
    }

    resultsJson[versionKey] = filename;

    // Write the updated JSON back to the file
    fs.writeFileSync(resultsJsonPath, JSON.stringify(resultsJson, null, 2));
}

/**
 * Runs the full benchmark pipeline for a single already-built `dist/<dir>` bundle.
 * Shared by normal and `--compare` runs so both variants are measured identically.
 * @param {string} dir - The dist subdirectory to benchmark.
 * @returns {Promise<{result: Object, memoryResult: Object, startupResult: Object, fileSize: number}>}
 */
const runOne = async (dir) => {
    let result = null;
    let memoryResult = null;

    if (!startupOnlyFlag) {
        console.log(`Running benchmark for ${dir}`);
        result = await runBenchmark(`http://localhost:8080/${dir}/`);

        console.log(`Running memory benchmark for ${dir}`);
        memoryResult = await runBenchmark(`http://localhost:8080/${dir}/#memory`);
    } else {
        console.log(`Skipping throughput and memory benchmarks for ${dir} (--startup-only)`);
    }

    console.log(`Running startup benchmark for ${dir}`);
    const startupResult = await runStartupBenchmark(`http://localhost:8080/${dir}/`);

    console.log(`Getting total size of the javascript bundle for ${dir}`);
    const fileSize = getJavaScriptBundleSize(`./dist/${dir}`);

    return { result, memoryResult, startupResult, fileSize };
};

/**
 * Compare mode entrypoint: benchmark `--base` and `--current` back-to-back on
 * the same browser, then fail the process when the candidate regresses beyond
 * `--threshold` percent. Intended for release/version-bump PRs in renderer/FTL:
 * build the base bundle (e.g. `main`) and the PR bundle into two `dist/` dirs,
 * then `node index.js --compare --base renderer-base --current renderer-pr`.
 */
const runCompare = async (base, current) => {
    if (!Number.isFinite(compareThreshold) || compareThreshold < 0) {
        console.error(`Invalid --threshold '${compareThresholdRaw}', expected a non-negative number (percent)`);
        process.exit(1);
    }

    for (const dir of [base, current]) {
        if (!fs.existsSync(`./dist/${dir}`)) {
            console.error(`Compare target './dist/${dir}' does not exist. Build both bundles first (e.g. copy dist/renderer to dist/${dir}).`);
            process.exit(1);
        }
    }

    const compareVersions = {
        [base]: lookupFrameworkVersion(base),
        [current]: lookupFrameworkVersion(current),
    };

    const compareResults = {};
    const compareMemory = {};
    const compareFileSize = {};
    const compareStartup = {};

    // Sequential on the same machine/browser setup keeps the comparison fair.
    for (const dir of [base, current]) {
        const { result, memoryResult, startupResult, fileSize } = await runOne(dir);
        if (result !== null) compareResults[dir] = result;
        if (memoryResult !== null) compareMemory[dir] = memoryResult;
        compareStartup[dir] = startupResult;
        compareFileSize[dir] = fileSize;
    }

    let processed;
    if (startupOnlyFlag) {
        processed = processStartupResults(compareStartup, compareFileSize);
    } else {
        processed = processResults(compareResults, compareMemory, compareFileSize, compareStartup);
    }
    console.log('Processed compare results:');
    console.log(processed);

    const comparison = compareBenchmarks({
        results: compareResults,
        memoryResults: compareMemory,
        startupResults: compareStartup,
        fileSizeResults: compareFileSize,
        processedResults: processed,
        base,
        current,
        thresholdPct: compareThreshold,
        strict: compareStrict,
        startupOnly: startupOnlyFlag,
    });

    console.log(`Compare ${base} vs ${current} (threshold +${compareThreshold}%${compareStrict ? ', strict' : ''}):`);
    console.log(comparison);

    const markdown = formatComparisonMarkdown(comparison, {
        browserVersion,
        frameworkVersions: compareVersions,
    });
    console.log(markdown);

    if (!fs.existsSync('./results')) {
        fs.mkdirSync('./results');
    }
    const stem = `compare_${base}_vs_${current}`;
    fs.writeFileSync(`./results/${stem}.json`, JSON.stringify({ ...comparison, browserVersion, frameworkVersions: compareVersions }, null, 2));
    fs.writeFileSync(`./results/${stem}.md`, markdown);
    console.log(`Comparison written to ./results/${stem}.json and ./results/${stem}.md`);

    // Also emit the standard side-by-side HTML report for visual inspection.
    const htmlFile = await writeResults(processed, compareVersions, browserVersion);
    console.log(`Side-by-side HTML report: ./results/${htmlFile}`);

    if (comparison.regressed) {
        console.error(`❌ REGRESSION: ${current} regressed vs ${base} beyond +${compareThreshold}%`);
        process.exitCode = 1;
    } else {
        console.log(`✅ NO REGRESSION: ${current} is within +${compareThreshold}% of ${base}`);
    }
};

if (compareFlag) {
    await runCompare(compareBase, compareCurrent);
} else {
    run(dirs[0]);
}