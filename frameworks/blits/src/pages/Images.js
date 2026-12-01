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

import Blits from '@lightningjs/blits'
import { runImageBenchmark } from '../../../../shared/imageBenchmark.js'
import { createBlitsImageLoader, blitsImageEventReceived } from '../../../../shared/imagePlatformAdapters.js'

export default Blits.Component('Images', {
  template: `
    <Element>
      <Element
        :for="img in $images"
        :src="$img.src"
        :x="$img.x"
        :y="$img.y"
        :w="$img.w"
        :h="$img.h"
        key="$img.src"
        @loaded="onImageLoaded"
        @error="onImageError"
      />
    </Element>
  `,
  state() {
    return {
      images: [],
      imageLoadedCount: 0,
      imageErrorCount: 0,
    }
  },
  hooks: {
    ready() {
      runImageBenchmark({
        loadImages: createBlitsImageLoader(this),
      }).catch((error) => console.error('Image benchmark failed:', error))
    },
  },
  methods: {
    onImageLoaded() {
      this.imageLoadedCount++
      blitsImageEventReceived(this)
    },
    onImageError() {
      this.imageErrorCount++
      blitsImageEventReceived(this)
    },
  },
})
