// The GraphQL documents the live source sends, kept apart from the class so the
// shape of a request is read (and reviewed) in one place.

export const ISSUE_EXTRAS = `query DeskaIssueExtras($ids:[ID!]!) { nodes(ids:$ids) { ... on Issue { id issueType { id } parent { id } subIssuesSummary { total completed } } } }`;

export const OPEN_ISSUE_IDS = `query($owner:String!, $name:String!, $after:String) {
          repository(owner:$owner, name:$name) {
            issues(first:100, after:$after, states:[OPEN]) { pageInfo { hasNextPage endCursor } nodes { id } }
          }
        }`;

export const NODES = `query($ids:[ID!]!) { nodes(ids:$ids) {
            ... on Issue { __typename id number title body state stateReason url createdAt updatedAt closedAt
              author { login } issueType { id } parent { id } subIssuesSummary { total completed } milestone { number }
              labels(first:50) { nodes { name } } assignees(first:20) { nodes { login } }
              repository { nameWithOwner } }
          } }`;

export const ISSUE_NODE_ID = `query($owner:String!,$repo:String!,$number:Int!) { repository(owner:$owner,name:$repo) { issue(number:$number) { id } } }`;

export const SYNC_ITEMS = `query DeskaSyncItems($org:String!, $num:Int!, $after:String) {
        organization: repositoryOwner(login:$org) { ... on ProjectV2Owner { projectV2(number:$num) {
          items(first:100, after:$after) {
            totalCount
            pageInfo { hasNextPage endCursor }
            nodes { id updatedAt content { ... on Issue { id } }
              fieldValues(first:50) { nodes {
                ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2FieldCommon { id name } } }
                ... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2FieldCommon { id name } } }
              } }
          }
        } } }
      } }`;

export const PROJECT_ITEM = `query($id:ID!) { node(id:$id) { ... on Issue { projectItems(first:50) { nodes {
        id updatedAt project { number owner { ... on Organization { login } ... on User { login } } }
        fieldValues(first:50) { nodes {
          ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2FieldCommon { id name } } }
          ... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2FieldCommon { id name } } }
        } }
      } } } } }`;
