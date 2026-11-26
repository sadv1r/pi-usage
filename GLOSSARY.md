# pi-usage

Queries monetary balances and subscription quotas for model-service accounts without substituting session spending for account data.

## Language

**Provider**: a service that offers models and manages billing or subscriptions.

**Query account**: the billing identity used for one balance or quota query. One provider may have multiple independent query accounts.

**Account balance**: the remaining monetary amount available to an account. It must include a currency.
_Avoid_: subscription balance, session cost

**Subscription quota**: the amount of a resource available within a subscription scope, expressed as calls, credits, or a percentage.
_Avoid_: account balance

**Quota window**: the period covered by a quota, such as five hours or one week. Reset times come from provider data.

**Session cost**: the model-call cost incurred during one conversation. It is neither an account balance nor a subscription quota.
