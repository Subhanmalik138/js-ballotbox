'use strict';

module.exports = {
  ...require('./tally'),
  ...require('./election'),
  ...require('./store'),
  ...require('./server'),
};
