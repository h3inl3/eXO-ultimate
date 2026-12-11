// drizzle-orm's optional expo-sqlite peer would otherwise pull React Native into the API.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'drizzle-orm') delete pkg.peerDependencies?.['expo-sqlite'];
      return pkg;
    },
  },
};
