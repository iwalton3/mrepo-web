import {defineComponent,html,Component} from 'vdx/framework.js';import {getRouter} from 'vdx/router.js';function getAttemptedPath(){try{const router=getRouter();const path=router?.currentRoute?.state?.path;if (path) return path;}catch (e){}
return window.location.hash||'#/';}
export class NotFoundPage extends Component{constructor(props){super(props);this.state={attemptedPath:getAttemptedPath()};}
template(){return html`
<div class="not-found-page">
<div class="not-found-card">
<div class="not-found-icon"><i class="mi mi-search"></i></div>
<h1>Page not found</h1>
<p class="not-found-path">${this.state.attemptedPath}</p>
<p class="not-found-hint">
The page you were looking for doesn't exist or has moved.
</p>
<a href="#/" class="not-found-home">Back to Now Playing</a>
</div>
</div>
`;}
static styles=`
        :host {
            display: block;
        }

        .not-found-page {
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 60vh;
            padding: 1rem;
        }

        .not-found-card {
            text-align: center;
            max-width: 480px;
        }

        .not-found-icon {
            font-size: 2.5rem;
            line-height: 1;
            margin-bottom: 1rem;
            color: var(--surface-400);
        }

        h1 {
            margin: 0 0 1rem;
            color: var(--text-primary, #e0e0e0);
        }

        .not-found-path {
            font-family: monospace;
            word-break: break-all;
            padding: 0.5rem 0.75rem;
            margin: 0 0 1rem;
            background: var(--surface-200, #2d2d2d);
            border-radius: 4px;
            color: var(--text-secondary, #a0a0a0);
        }

        .not-found-hint {
            margin: 0 0 1.5rem;
            color: var(--text-secondary, #a0a0a0);
        }

        .not-found-home {
            display: inline-block;
            padding: 0.5rem 1rem;
            background: var(--primary-500, #2196f3);
            color: #fff;
            text-decoration: none;
            border-radius: 8px;
            font-weight: 600;
        }

        .not-found-home:hover {
            background: var(--primary-400, #42a5f5);
        }
    `}
export default defineComponent('not-found-page',NotFoundPage);