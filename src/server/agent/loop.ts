import { ReactAgent } from './reactAgent';

export class TAOLoop {
    private agent: ReactAgent;

    constructor() {
        this.agent = new ReactAgent();
    }

    public async run(input: string) {
        const observation = await this.agent.observe(input);
        const action = await this.agent.think(observation);
        const result = await this.agent.act(action);
        return result;
    }
}