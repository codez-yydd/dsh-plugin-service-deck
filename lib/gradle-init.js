import fs from 'node:fs/promises'
import path from 'node:path'
import { GRADLE_JAVA_OPTIONS_PROPERTY } from './java-run-config.js'

export const GRADLE_MAIN_CLASS_PROPERTY = 'dsh.serviceDeck.mainClass'

export const GRADLE_INIT_SOURCE = [
  'gradle.projectsEvaluated {',
  '  gradle.rootProject.allprojects { project ->',
  '    project.tasks.withType(org.gradle.api.tasks.JavaExec).configureEach { task ->',
  "      if (task.name == 'bootRun' || task.name == 'run') {",
  `        def target = System.getProperty('${GRADLE_MAIN_CLASS_PROPERTY}')`,
  '        if (target) {',
  "          if (task.hasProperty('mainClass')) {",
  '            task.mainClass.set(target)',
  "          } else if (task.hasProperty('mainClassName')) {",
  '            task.mainClassName = target',
  '          }',
  '        }',
  `      def encoded = System.getProperty('${GRADLE_JAVA_OPTIONS_PROPERTY}')`,
  '      if (encoded) {',
  '        def bytes = java.util.Base64.getUrlDecoder().decode(encoded.toString())',
  "        def options = new groovy.json.JsonSlurper().parseText(new String(bytes, 'UTF-8'))",
  '        if (options.profiles) {',
  "          task.systemProperty('spring.profiles.active', options.profiles.join(','))",
  '        }',
  '        if (options.jvmOptions) {',
  '          task.jvmArgs(options.jvmOptions as String[])',
  '        }',
  '        if (options.programArgs) {',
  '          task.args(options.programArgs as String[])',
  '        }',
  '      }',
  '      }',
  '    }',
  '  }',
  '}',
  '',
].join('\n')

/**
 * Gradle has no command-line switch for selecting a JavaExec main class.
 * A temporary init script supplies that setting without touching project files.
 */
export async function createGradleInitScript(parentDirectory) {
  const directory = await fs.mkdtemp(path.join(parentDirectory, 'dsh-service-deck-gradle-'))
  const file = path.join(directory, 'main-class.init.gradle')
  await fs.writeFile(file, GRADLE_INIT_SOURCE, 'utf8')
  return {
    file,
    async cleanup() {
      await fs.rm(directory, { recursive: true, force: true })
    },
  }
}
