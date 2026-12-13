/* eslint-disable @typescript-eslint/no-var-requires */
const { merge } = require('webpack-merge');
const common = require('./webpack.common.js');

module.exports = env => {
    env.mode = "development";
    return merge(common(env), {
        devtool: 'inline-source-map',
        mode: 'development'
    });
};