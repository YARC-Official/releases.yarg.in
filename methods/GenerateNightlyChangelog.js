import fs from "fs/promises";
import path from "path";

import { NIGHTLYYARG_CHANGELOG_FOLDER } from "../utils/const.js";
import { GetBranchCommitCounts, GetCommitsBetween, GetSortedReleases, GetSubmoduleChanges } from "../utils/Github.js";

const data = await GetSortedReleases("YARC-Official", "YARG-BleedingEdge", 2);
const releases = data.repository.releases.nodes;

if(releases.length < 2) {
    console.log("::error Less then two releases received");
    process.exit(1);
}

const currentTag = releases[0].tagName;
const previousTag = releases[1].tagName;

const branchCommits = await GetBranchCommitCounts("YARC-Official", "YARG", "dev");

function FindBuiltCommit(tag) {
    const commit = branchCommits.find(({ commitCount }) => `b${commitCount}` === tag);

    if (!commit) {
        console.log(`::error::Could not find the commit ${tag} was built from`);
        process.exit(1);
    }

    return commit.oid;
}

const commits = await GetCommitsBetween(
    "YARC-Official",
    "YARG",
    FindBuiltCommit(previousTag),
    FindBuiltCommit(currentTag)
);

const coreChanges = await GetSubmoduleChanges("YARC-Official", "YARG", "YARG.Core", commits.map(({ sha }) => sha));
const coreMasterCommits = await GetBranchCommitCounts("YARC-Official", "YARG.Core", "master");
const unlistedCoreShas = new Set(coreMasterCommits.map(({ oid }) => oid));

async function TakeCoreCommits({ previousSha, currentSha }) {
    const coreCommits = await GetCommitsBetween("YARC-Official", "YARG.Core", previousSha, currentSha);
    return coreCommits.filter(({ sha }) => unlistedCoreShas.delete(sha));
}

function FormatCommit({ sha, author, commit }) {
    const separator = "\n";
    const summary = commit.message.split(separator)[0].trim();
    const description = commit.message.substring(summary.length).trim();

    return {
        sha,
        author: author?.login ?? commit.author?.name ?? null,
        summary,
        description,
    }
}

function FormatCoreCommit(coreCommit) {
    const formattedCommit = FormatCommit(coreCommit);
    return { ...formattedCommit, summary: formattedCommit.summary.replace(/\(#(\d+)\)$/, "(YARG.Core #$1)") };
}

const formattedCommits = [];

for (const commit of commits) {
    const coreChange = coreChanges.get(commit.sha);
    const coreCommits = coreChange ? await TakeCoreCommits(coreChange) : [];

    if (!coreChange?.isOnlyChange || coreCommits.length === 0) {
        formattedCommits.push(FormatCommit(commit));
    }

    formattedCommits.push(...coreCommits.map(FormatCoreCommit));
}

const output = {
    commits: formattedCommits
};

const savePath = path.join(NIGHTLYYARG_CHANGELOG_FOLDER, currentTag);
await fs.writeFile(savePath, JSON.stringify(output, null, 2));
