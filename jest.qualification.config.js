// jest.qualification.config.js
// Dedicated config for database qualification tests.
// Provisions a disposable PostgreSQL database before executing tests.
// CI workflow must start PostgreSQL and run: pnpm test:qualification
module.exports = {
    preset: 'ts-jest',
    transform: { '^.+\\.tsx?$': ['ts-jest', { tsconfig: { jsx: 'react-jsx' } }] },
    testEnvironment: 'node',
    roots: ['<rootDir>/qualification'],
    testMatch: ['**/?(*.)+(spec|test).ts?(x)'],
    transformIgnorePatterns: ['/node_modules/'],
    moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/$1',
    },
};
