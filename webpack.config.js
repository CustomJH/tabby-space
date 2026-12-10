const path = require('path')

module.exports = (_env, argv = {}) => {
  const isDev = argv.mode === 'development'
  return {
    target: 'node',
    entry: path.resolve(__dirname, 'src/index.ts'),
    context: __dirname,
    devtool: isDev ? 'source-map' : false,
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: 'index.js',
      libraryTarget: 'commonjs2',
      clean: true,
    },
    optimization: {
      // Preserve Angular 15 JIT decorator/class metadata intact, matching Tabby's built-in plugins.
      minimize: false,
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          use: {
            loader: 'ts-loader',
            options: {
              configFile: path.resolve(__dirname, 'tsconfig.json'),
            },
          },
          exclude: /node_modules/,
        },
      ],
    },
    externals: [
      'electron',
      /^@angular\/.*/,
      /^@ng-bootstrap\/.*/,
      /^rxjs(\/.*)?$/,
      /^tabby-.*/,
    ],
  }
}
