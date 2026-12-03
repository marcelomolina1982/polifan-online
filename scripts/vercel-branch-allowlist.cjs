// Vercel Ignored Build Step.
// 0 => SKIP deployment; 1 => BUILD deployment.
// Whitelist only the exact project/branch pairs already used in production
// and the isolated read-only IronNest test project.
const allowed = new Map([
  ['prj_ZDDrywKjX6lBXYL8LsYDNrhJhT01', new Set(['app-v2-parallel'])],
  ['prj_BVH6xcl7iSdhFvUXp2XJJBvTLmJu', new Set(['main', 'recovery-sparrow-ui-20260908'])],
  ['prj_IiFeZBpKJ6nBZHYTwkT2XRlC1aq4', new Set(['experiment/ironnest-integrated-20261201'])]
])
const project = String(process.env.VERCEL_PROJECT_ID || '')
const branch = String(process.env.VERCEL_GIT_COMMIT_REF || '')
const build = allowed.get(project)?.has(branch) === true
console.log(build ? 'Vercel: branch permitted for designated project' : 'Vercel: skip non-allowlisted project/branch')
process.exit(build ? 1 : 0)
