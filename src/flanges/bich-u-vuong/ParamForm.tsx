import React from 'react';
import { RectFlangeParamFields } from '../../core/components/RectFlangeParamFields';
import type { BichUParams, FlangeParamFormProps } from '../../core/types';

export const BichUParamForm: React.FC<FlangeParamFormProps<BichUParams>> = ({
  params,
  computed,
  onChange,
}) => {
  return (
    <RectFlangeParamFields
      isUFlange={true}
      params={params}
      computed={computed}
      onChange={onChange}
    />
  );
};
