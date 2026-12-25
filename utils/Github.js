import { graphql } from "@octokit/graphql";

/**
 * @param {string} query
 * @param {Object} variables
 */
export async function GithubGraphQL(query, variables) {
    const data = await graphql(query, {
        ...variables,
        headers: {
            authorization: `token ${process.env.GITHUB_TOKEN}`
        }
    });

    return data;
}

/**
 * @param {string} repositoryAuthor
 * @param {string} repositoryName
 * @param {number} [quantity] - How many releases will be returned.
 */
export async function GetSortedReleases(repositoryAuthor, repositoryName, quantity = 100) {
    const data = await GithubGraphQL(`
        query($owner: String!, $repo: String!, $quantity: Int!) {
            repository(owner: $owner, name: $repo) {
                    releases(first: $quantity, orderBy: {field: CREATED_AT, direction: DESC}) {
                nodes {
                    tagName,
                    publishedAt
                }
                }
            }
        }
    `, {
        owner: repositoryAuthor,
        repo: repositoryName,
        quantity
    });

    return data;
}

export async function GetBranchCommitCounts(repositoryAuthor, repositoryName, branch) {
    const data = await GithubGraphQL(`
        query($owner: String!, $repo: String!, $branch: String!) {
            repository(owner: $owner, name: $repo) {
                ref(qualifiedName: $branch) {
                    target {
                        ... on Commit {
                            history(first: 100) {
                                nodes {
                                    oid
                                    parents(first: 1) { nodes { oid } }
                                    history { totalCount }
                                }
                            }
                        }
                    }
                }
            }
        }
    `, {
        owner: repositoryAuthor,
        repo: repositoryName,
        branch
    });

    const nodes = data.repository.ref.target.history.nodes;
    const nodesByOid = new Map(nodes.map(node => [node.oid, node]));
    const commits = [];

    for (let node = nodes[0]; node; node = nodesByOid.get(node.parents.nodes[0]?.oid)) {
        commits.push({ oid: node.oid, commitCount: node.history.totalCount });
    }

    return commits;
}

export async function GetCommitsBetween(repositoryAuthor, repositoryName, baseSha, headSha) {
    const response = await fetch(
        `https://api.github.com/repos/${repositoryAuthor}/${repositoryName}/compare/${baseSha}...${headSha}`,
        { headers: { authorization: `token ${process.env.GITHUB_TOKEN}` } }
    );

    if (!response.ok) {
        throw new Error(`Failed to compare ${baseSha}...${headSha}: HTTP ${response.status}`);
    }

    const { commits } = await response.json();
    return commits.reverse();
}

export async function GetSubmoduleChanges(repositoryAuthor, repositoryName, submodulePath, shas) {
    if (shas.length === 0) {
        return new Map();
    }

    const data = await GithubGraphQL(`
        query($owner: String!, $repo: String!, $path: String!) {
            repository(owner: $owner, name: $repo) {
                ${shas.map(sha => `
                    commit_${sha}: object(oid: "${sha}") {
                        ... on Commit {
                            oid
                            changedFilesIfAvailable
                            file(path: $path) { oid }
                            parents(first: 1) { nodes { file(path: $path) { oid } } }
                        }
                    }
                `).join("")}
            }
        }
    `, {
        owner: repositoryAuthor,
        repo: repositoryName,
        path: submodulePath
    });

    const changes = Object.values(data.repository).map(commit => ({
        sha: commit.oid,
        previousSha: commit.parents.nodes[0].file.oid,
        currentSha: commit.file.oid,
        isOnlyChange: commit.changedFilesIfAvailable === 1
    }));

    return new Map(changes
        .filter(({ previousSha, currentSha }) => previousSha !== currentSha)
        .map(change => [change.sha, change]));
}
